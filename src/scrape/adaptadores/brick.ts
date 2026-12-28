import { parse, type HTMLElement } from "node-html-parser";
import { mercadoPorId, MERCADOS, PRINCIPAL } from "../../domain/mercados.js";
import { foldText } from "../../domain/text.js";
import {
  cantidad, coordenadas, leerPrecio, metrosRazonables, separarZona, textoPlano, tipoCanonico, ubicacion,
} from "../normalizar.js";
import { AVISO_VACIO, CambioDeFormato, type Adaptador, type Aviso } from "../tipos.js";
import { inmuebleLd, precioLd } from "./datos-ld.js";

const SITIO = "brick.com.ar";

/** Red Brick: el listado de un partido entra en una página. */
export const brick: Adaptador = {
  id: "brick",
  nombre: "Brick",
  familia: "propia",
  pausaMs: 3000,
  fichas: "faltantes",
  tiposRecorridos: null,
  detectar: ({ url }) => (new URL(url).hostname.replace(/^www\./, "") === SITIO ? 1 : 0),
  clave: claveBrick,
  async *listar(fuente, cliente) {
    const { partido } = mercadoPorId(fuente.market_id) ?? PRINCIPAL;
    const base = `${new URL(fuente.web).origin}/propiedades-en-venta?ubicacion=${encodeURIComponent(foldText(partido).toUpperCase())}`;
    const { cuerpo, ref } = await cliente.get(base);
    const { avisos, total } = leerListadoBrick(cuerpo, base, fuente.nombre);
    yield { avisos, ref };
    return avisos.length >= total
      ? { completa: true }
      : { completa: false, motivo: `El sitio anuncia ${total} avisos y se vieron ${avisos.length}` };
  },
  async ficha(url, fuente, cliente) {
    const pagina = await cliente.get(url);
    return { aviso: leerFichaBrick(pagina.cuerpo, url, fuente.nombre), ref: pagina.ref };
  },
};

export function claveBrick(url: string): string | null {
  const { hostname, pathname } = new URL(url);
  const id = hostname.replace(/^www\./, "") === SITIO && /^\/propiedades\/(\d+)-/.exec(pathname)?.[1];
  return id ? `${SITIO}:${id}` : null;
}

export function leerListadoBrick(html: string, base: string, inmobiliaria: string) {
  const documento = parse(html);
  const total = /(\d+) propiedades? en venta en/i.exec(documento.textContent.replace(/\s+/g, " "))?.[1];
  const avisos = new Map<string, Aviso>();
  for (const enlace of documento.querySelectorAll('a[href*="/propiedades/"]')) {
    const url = new URL(enlace.getAttribute("href")!, base).href;
    const clave = claveBrick(url);
    const texto = clave && !avisos.has(clave) ? textoDeTarjeta(enlace) : null;
    if (clave && texto) avisos.set(clave, { ...leerTarjeta(texto), clave, idEnFuente: clave.split(":")[1], url, inmobiliaria });
  }
  if (total === undefined || (Number(total) > 0 && avisos.size === 0)) {
    throw new CambioDeFormato("El listado de Brick no tiene la forma esperada");
  }
  return { avisos: [...avisos.values()], total: Number(total) };
}

/** La tarjeta no tiene una clase propia: es el bloque más chico que rodea al enlace y trae el título. */
function textoDeTarjeta(enlace: HTMLElement): string | null {
  for (let nodo: HTMLElement | null = enlace; nodo; nodo = nodo.parentNode) {
    const texto = (textoPlano(nodo.innerHTML) ?? "").replace(/\s+/g, " ");
    if (/ en venta en .*(?:U\$S|\$|consult)/i.test(texto)) return texto;
  }
  return null;
}

/** "Venta PH en Venta en LANUS ESTE / LANUS TUCUMAN al 2700 3 amb 2 dorm 1 baños 130 m² U$S 147.000.-" */
function leerTarjeta(texto: string): Omit<Aviso, "clave" | "idEnFuente" | "url"> {
  const plegado = foldText(texto);
  const partes = /(?:^|venta )(\S+(?: \S+)?) en venta en ([^/]+?) \/ ([^/]+)/i.exec(plegado);
  const zona = separarZona(partes?.[2] ?? null).zona;
  return {
    ...AVISO_VACIO,
    tipo: tipoCanonico(partes?.[1] ?? null),
    ...leerPrecio(/(?:U\$S|\$)\s*[\d.]+/i.exec(texto)?.[0] ?? null),
    ...ubicacion(zona, MERCADOS.find(({ partido }) => partes?.[3]?.startsWith(foldText(partido)))?.partido ?? null),
    ambientes: cantidad(/(\d+) amb/.exec(plegado)?.[1] ?? null),
    dormitorios: cantidad(/(\d+) dorm/.exec(plegado)?.[1] ?? null),
    banos: cantidad(/(\d+) banos/.exec(plegado)?.[1] ?? null),
  };
}

export function leerFichaBrick(html: string, url: string, inmobiliaria: string): Aviso {
  const clave = claveBrick(url);
  const documento = parse(html);
  const item = inmuebleLd(documento, "Product");
  if (!clave || !item) throw new CambioDeFormato(`La ficha no tiene la forma esperada: ${url}`);
  const dato = (nombre: string) => item.additionalProperty?.find((par) => par.name === nombre)?.value ?? null;
  // El dato estructurado corta la descripción: la entera está en la página.
  const inicio = item.description?.replace(/\.{3}$/, "").slice(0, 60) ?? "";
  const entera = documento.querySelectorAll("p, div").find((nodo) => {
    const texto = nodo.childNodes.filter((hijo) => hijo.nodeType === 3).map((hijo) => hijo.text).join(" ").trim();
    return inicio !== "" && texto.startsWith(inicio);
  });
  return {
    ...AVISO_VACIO,
    clave,
    idEnFuente: clave.split(":")[1],
    url,
    operacion: /-en-venta-/.test(url) ? "venta" : "alquiler",
    tipo: tipoCanonico(/^\/propiedades\/\d+-(.+?)-en-/.exec(new URL(url).pathname)?.[1]?.replaceAll("-", " ") ?? null),
    titulo: textoPlano(item.name),
    ...leerPrecio(precioLd(item)),
    direccion: textoPlano(item.address?.streetAddress),
    zona: separarZona(item.address?.addressLocality ?? null).zona,
    ambientes: cantidad(dato("Ambientes")),
    dormitorios: cantidad(dato("Dormitorios")),
    banos: cantidad(dato("Baños")),
    m2Terreno: metrosRazonables(dato("SuperficieTotal")),
    m2Cubiertos: metrosRazonables(dato("SuperficieCubierta")),
    descripcion: textoPlano(entera?.innerHTML) ?? textoPlano(item.description),
    ...coordenadas(item.geo?.latitude, item.geo?.longitude),
    inmobiliaria,
    ficha: true,
  };
}
