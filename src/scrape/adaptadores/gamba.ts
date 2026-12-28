import { parse } from "node-html-parser";
import { foldText } from "../../domain/text.js";
import {
  cantidad, leerPrecio, metrosLibres, metrosRazonables, separarZona, textoPlano, tipoCanonico, ubicacion,
} from "../normalizar.js";
import { normalizeZone } from "../../domain/normalize.js";
import { AVISO_VACIO, CambioDeFormato, type Adaptador, type Aviso } from "../tipos.js";

const SITIO = "gambapropiedades.com.ar";

/** Web propia de Gamba: todo el catálogo viene en una sola página. */
export const gamba: Adaptador = {
  id: "gamba",
  nombre: "Gamba",
  familia: "propia",
  pausaMs: 3000,
  fichas: "faltantes",
  tiposRecorridos: null,
  detectar: ({ url }) => (new URL(url).hostname.replace(/^www\./, "") === SITIO ? 1 : 0),
  clave: claveGamba,
  async *listar(fuente, cliente) {
    const base = `${new URL(fuente.web).origin}/propiedades.html`;
    const { cuerpo, ref } = await cliente.get(base);
    yield { avisos: leerListadoGamba(cuerpo, base, fuente.nombre), ref };
    return { completa: true };
  },
  async ficha(url, fuente, cliente) {
    const pagina = await cliente.get(url);
    return { aviso: leerFichaGamba(pagina.cuerpo, url, fuente.nombre), ref: pagina.ref };
  },
};

export function claveGamba(url: string): string | null {
  const { hostname, pathname } = new URL(url);
  if (hostname.replace(/^www\./, "") !== SITIO) return null;
  const id = /^\/propiedades\/[\w-]+-(\d+)\.html$/.exec(pathname)?.[1];
  return id ? `${SITIO}:${id}` : null;
}

/** "Sucre 1639, Lomas de Zamora" o solo "Uriarte 800", con la localidad aparte. */
function lugar(texto: string | null, localidad: string | null) {
  const { direccion, zona } = separarZona(texto);
  return direccion ? { direccion, ...ubicacion(zona, null) } : { direccion: texto, ...ubicacion(normalizeZone(localidad), null) };
}

export function leerListadoGamba(html: string, base: string, inmobiliaria: string): Aviso[] {
  const avisos = parse(html).querySelectorAll("article.pcard[data-op]").flatMap((tarjeta) => {
    const url = new URL(tarjeta.querySelector("a.pcard__link")?.getAttribute("href") ?? "", base).href;
    const clave = claveGamba(url);
    if (!clave) return [];
    const etiquetas = foldText(tarjeta.querySelector(".pcard__badges")?.text ?? "");
    return {
      ...AVISO_VACIO,
      clave,
      idEnFuente: clave.split(":")[1],
      url,
      operacion: tarjeta.getAttribute("data-op") === "Venta" ? "venta" : "alquiler",
      tipo: tipoCanonico(tarjeta.getAttribute("data-tipo") ?? null),
      titulo: textoPlano(tarjeta.querySelector(".pcard__title")?.innerHTML),
      ...leerPrecio(textoPlano(tarjeta.querySelector(".pcard__price")?.innerHTML)),
      ...lugar(textoPlano(tarjeta.querySelector(".pcard__loc")?.innerHTML), tarjeta.getAttribute("data-loc") ?? null),
      ambientes: cantidad(tarjeta.getAttribute("data-amb") ?? null),
      reservada: /reservad/.test(etiquetas) ? "Reservada" : /vendid/.test(etiquetas) ? "Vendida" : null,
      inmobiliaria,
    } satisfies Aviso;
  });
  if (avisos.length === 0) throw new CambioDeFormato("El catálogo de Gamba no tiene la forma esperada");
  return avisos;
}

export function leerFichaGamba(html: string, url: string, inmobiliaria: string): Aviso {
  const clave = claveGamba(url);
  const documento = parse(html);
  const datos = new Map(
    documento.querySelectorAll(".spec").map((nodo) => [
      foldText(nodo.querySelector(".spec__k")?.text ?? "").trim().replace(/s$/, ""),
      textoPlano(nodo.querySelector(".spec__v")?.innerHTML),
    ]),
  );
  const etiquetas = foldText(documento.querySelector(".detail__title .chips")?.text ?? "");
  if (!clave || !datos.has("tipo")) throw new CambioDeFormato(`La ficha no tiene la forma esperada: ${url}`);
  const cubiertos = metrosRazonables(datos.get("cubierta") ?? datos.get("construida") ?? null);
  const terreno = metrosRazonables(datos.get("total") ?? null);
  const comodidades = documento.querySelectorAll(".amenity").map((nodo) => textoPlano(nodo.innerHTML) ?? "").filter(Boolean);
  const medidas = datos.get("medida");
  return {
    ...AVISO_VACIO,
    clave,
    idEnFuente: clave.split(":")[1],
    url,
    operacion: /alquiler/.test(etiquetas) ? "alquiler" : "venta",
    tipo: tipoCanonico(datos.get("tipo") ?? null),
    titulo: textoPlano(documento.querySelector("h1")?.innerHTML),
    ...leerPrecio(textoPlano(documento.querySelector(".detail__price")?.innerHTML)),
    ...lugar(textoPlano(documento.querySelector(".detail__title .pcard__loc")?.innerHTML), datos.get("localidad") ?? null),
    ambientes: cantidad(datos.get("ambiente") ?? null),
    dormitorios: cantidad(datos.get("dormitorio") ?? null),
    banos: cantidad(datos.get("bano") ?? null),
    cochera: comodidades.some((texto) => /^cochera/i.test(texto)) ? "Sí" : null,
    m2Cubiertos: cubiertos,
    m2Terreno: terreno,
    m2Libres: metrosLibres(terreno, cubiertos),
    aptoCredito: comodidades.some((texto) => /^apto cr/i.test(texto)) ? "Sí" : null,
    reservada: /reservad/.test(etiquetas) ? "Reservada" : /vendid/.test(etiquetas) ? "Vendida" : null,
    descripcion: textoPlano(documento.querySelector(".prose")?.innerHTML),
    detalles: [...(medidas ? [`Lote ${medidas}`] : []), ...comodidades].join(", ") || null,
    inmobiliaria,
    ficha: true,
  };
}
