import { parse } from "node-html-parser";
import { foldText } from "../../domain/text.js";
import {
  cantidad, coordenadas, leerPrecio, metrosLibres, metrosRazonables, separarZona, textoPlano, tipoCanonico, ubicacion,
} from "../normalizar.js";
import { AVISO_VACIO, CambioDeFormato, type Adaptador, type Aviso } from "../tipos.js";
import { inmuebleLd, precioLd } from "./datos-ld.js";

const SITIO = "ramallopropiedades.com.ar";

/** Web propia de Ramallo: todo el catálogo viene en una sola página. */
export const ramallo: Adaptador = {
  id: "ramallo",
  nombre: "Ramallo",
  familia: "propia",
  pausaMs: 3000,
  fichas: "faltantes",
  tiposRecorridos: null,
  detectar: ({ url }) => (new URL(url).hostname.replace(/^www\./, "") === SITIO ? 1 : 0),
  clave: claveRamallo,
  async *listar(fuente, cliente) {
    const base = `${new URL(fuente.web).origin}/propiedades/`;
    const { cuerpo, ref } = await cliente.get(base);
    yield { avisos: leerListadoRamallo(cuerpo, base, fuente.nombre), ref };
    return { completa: true };
  },
  async ficha(url, fuente, cliente) {
    const pagina = await cliente.get(url);
    return { aviso: leerFichaRamallo(pagina.cuerpo, url, fuente.nombre), ref: pagina.ref };
  },
};

export function claveRamallo(url: string): string | null {
  const { hostname, pathname } = new URL(url);
  if (hostname.replace(/^www\./, "") !== SITIO) return null;
  const id = /^\/propiedades\/[\w-]+-(\d+)\/?$/.exec(pathname)?.[1];
  return id ? `${SITIO}:${id}` : null;
}

export function leerListadoRamallo(html: string, base: string, inmobiliaria: string): Aviso[] {
  const avisos = parse(html).querySelectorAll("a.card[data-tipo]").flatMap((tarjeta) => {
    const url = new URL(tarjeta.getAttribute("href") ?? "", base).href;
    const clave = claveRamallo(url);
    if (!clave) return [];
    const { direccion, zona } = separarZona(textoPlano(tarjeta.querySelector(".dir")?.innerHTML));
    const datos = foldText(tarjeta.querySelector(".meta")?.text ?? "");
    const etiquetas = foldText(tarjeta.querySelectorAll(".tag").map((nodo) => nodo.text).join(" "));
    return {
      ...AVISO_VACIO,
      clave,
      idEnFuente: clave.split(":")[1],
      url,
      operacion: /venta/i.test(tarjeta.getAttribute("data-op") ?? "") ? "venta" : "alquiler",
      tipo: tipoCanonico(tarjeta.getAttribute("data-tipo") ?? null),
      titulo: textoPlano(tarjeta.querySelector(".tit")?.innerHTML),
      ...leerPrecio(textoPlano(tarjeta.querySelector(".precio")?.innerHTML)),
      direccion,
      ...ubicacion(zona, null),
      dormitorios: cantidad(/(\d+) dorm/.exec(datos)?.[1] ?? null),
      banos: cantidad(/(\d+) bano/.exec(datos)?.[1] ?? null),
      aptoCredito: etiquetas.includes("apto credito") ? "Sí" : null,
      reservada: etiquetas.includes("vendid") ? "Vendida" : etiquetas.includes("reservad") ? "Reservada" : null,
      inmobiliaria,
    } satisfies Aviso;
  });
  if (avisos.length === 0) throw new CambioDeFormato("El catálogo de Ramallo no tiene la forma esperada");
  return avisos;
}

export function leerFichaRamallo(html: string, url: string, inmobiliaria: string): Aviso {
  const clave = claveRamallo(url);
  const documento = parse(html);
  const item = inmuebleLd(documento, "RealEstateListing");
  if (!clave || !item) throw new CambioDeFormato(`La ficha no tiene la forma esperada: ${url}`);
  const cifras = new Map(
    documento.querySelectorAll(".cifras div").map((nodo) => [
      foldText(nodo.querySelector("span")?.text ?? "").replace(/s$/, ""),
      textoPlano(nodo.querySelector("strong")?.innerHTML),
    ]),
  );
  const tecnica = new Map(
    documento.querySelectorAll("dl.dl div").map((nodo) => [
      foldText(nodo.querySelector("dt")?.text ?? ""),
      textoPlano(nodo.querySelector("dd")?.innerHTML),
    ]),
  );
  const caracteristicas = documento.querySelectorAll("ul.carac li").map((nodo) => textoPlano(nodo.innerHTML) ?? "");
  const cubiertos = metrosRazonables(cifras.get("cubierto") ?? null);
  const terreno = metrosRazonables(cifras.get("totale") ?? null);
  return {
    ...AVISO_VACIO,
    clave,
    idEnFuente: clave.split(":")[1],
    url,
    operacion: /alquiler/i.test(tecnica.get("operacion") ?? "") ? "alquiler" : "venta",
    tipo: tipoCanonico(tecnica.get("tipo") ?? null),
    titulo: textoPlano(item.name),
    ...leerPrecio(precioLd(item)),
    direccion: textoPlano(item.address?.streetAddress),
    ...ubicacion(separarZona(item.address?.addressLocality ?? null).zona, null),
    ambientes: cantidad(cifras.get("ambiente") ?? null),
    dormitorios: cantidad(cifras.get("dormitorio") ?? null),
    banos: cantidad(cifras.get("bano") ?? null),
    cochera: caracteristicas.some((texto) => /^cochera/i.test(texto)) ? "Sí" : null,
    m2Cubiertos: cubiertos,
    m2Terreno: terreno,
    m2Libres: metrosLibres(terreno, cubiertos),
    aptoCredito: caracteristicas.some((texto) => /^apto cr/i.test(texto)) ? "Sí" : null,
    descripcion: textoPlano(documento.querySelector(".texto")?.innerHTML)?.replace(/^La propiedad\s*/, "") || null,
    detalles: caracteristicas.filter(Boolean).join(", ") || null,
    ...coordenadas(item.geo?.latitude, item.geo?.longitude),
    inmobiliaria,
    ficha: true,
  };
}
