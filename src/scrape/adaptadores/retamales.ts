import { parse } from "node-html-parser";
import { medidasDelLote } from "../../domain/lectura.js";
import { partidoCanonico, zonaConocida } from "../../domain/mercados.js";
import { asNumber, normalizeZone } from "../../domain/normalize.js";
import { foldText } from "../../domain/text.js";
import {
  cantidad, leerPrecio, metrosLibres, metrosRazonables, textoPlano, tipoCanonico, ubicacion, type Precio,
} from "../normalizar.js";
import { AVISO_VACIO, CambioDeFormato, type Adaptador, type Aviso } from "../tipos.js";

const SITIO = "jretamales.com.ar";
const TIPOS = `https://${SITIO}/wp-sitemap-taxonomies-property-type-1.xml`;

/**
 * Web propia de Retamales (WordPress). La tarjeta no dice el tipo ni la zona: se recorren las páginas
 * de los tipos que son vivienda y se abre cada casa en venta. Son pocas, así que se releen siempre.
 */
export const retamales: Adaptador = {
  id: "retamales",
  nombre: "Retamales",
  familia: "propia",
  pausaMs: 3000,
  fichas: "ninguna",
  tiposRecorridos: null,
  detectar: ({ url }) => (new URL(url).hostname.replace(/^www\./, "") === SITIO ? 1 : 0),
  clave: claveRetamales,
  async *listar(fuente, cliente) {
    const urls = new Set<string>();
    for (const tipo of tiposDeVivienda((await cliente.get(TIPOS)).cuerpo)) {
      const vistas = new Set<string>();
      for (let pagina: string | null = tipo; pagina && !vistas.has(pagina); ) {
        vistas.add(pagina);
        const listado = leerListadoRetamales((await cliente.get(pagina)).cuerpo);
        for (const url of listado.enVenta) urls.add(url);
        pagina = listado.siguiente;
      }
    }
    if (urls.size === 0) throw new CambioDeFormato("Retamales no muestra ninguna casa en venta: revisar el adaptador");
    for (const url of urls) {
      const { cuerpo, ref } = await cliente.get(url);
      yield { avisos: [leerFichaRetamales(cuerpo, url, fuente.nombre)], ref };
    }
    return { completa: true };
  },
  async ficha(url, fuente, cliente) {
    const { cuerpo, ref } = await cliente.get(url);
    return { aviso: leerFichaRetamales(cuerpo, url, fuente.nombre), ref };
  },
};

export function claveRetamales(url: string): string | null {
  const { hostname, pathname } = new URL(url);
  if (hostname.replace(/^www\./, "") !== SITIO) return null;
  const nombre = /^\/property\/([\w-]+)\/?$/.exec(pathname)?.[1];
  return nombre ? `${SITIO}:${nombre}` : null;
}

/** Salen del mapa del sitio: si mañana suman otro tipo de casa, se lee solo. */
export function tiposDeVivienda(xml: string): string[] {
  const tipos = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)]
    .map(([, url]) => url.trim())
    .filter((url) => tipoCanonico(/\/property-type\/([\w-]+)/.exec(url)?.[1].replaceAll("-", " ") ?? null));
  if (tipos.length === 0) throw new CambioDeFormato("Retamales ya no publica sus tipos de propiedad");
  return tipos;
}

export function leerListadoRetamales(html: string): { enVenta: string[]; siguiente: string | null } {
  const documento = parse(html);
  const enVenta = documento.querySelectorAll(".holder").flatMap((tarjeta) => {
    const url = tarjeta.querySelector(".prop-title a")?.getAttribute("href");
    const venta = /venta/.test(foldText(tarjeta.querySelector(".prop-tag")?.text ?? ""));
    return url && venta && claveRetamales(url) ? [url] : [];
  });
  return { enVenta, siguiente: documento.querySelector("a.next.page-numbers")?.getAttribute("href") ?? null };
}

/** Escribe "$160.000" en las ventas y "$900.000/month" en los alquileres: en una venta, son dólares. */
function precioDeVenta(texto: string | null): Precio {
  const enDolares = leerPrecio(texto?.replace(/^\$/, "USD ") ?? null);
  return enDolares.precio === null ? leerPrecio(texto) : { ...enDolares, precioTexto: texto };
}

/** "Mamberti 1476, B1825BKW Lanús, Provincia de Buenos Aires" o "Correa 255 Temperley". */
function zonaDelMapa(direccion: string | null): string | null {
  for (const parte of (direccion ?? "").split(/[,.\n]/)) {
    const palabras = parte.replace(/\b[a-z]\d{4}[a-z]{0,3}\b/gi, "").trim().split(/\s+/);
    // La zona va al final: se prueba con las últimas palabras, de más a menos.
    for (let i = Math.max(0, palabras.length - 5); i < palabras.length; i++) {
      const zona = zonaConocida(palabras.slice(i).join(" "));
      if (zona) return zona.nombre;
    }
  }
  return null;
}

/** "Mitre 145 Temperley" → "Mitre 145". */
function sinZona(titulo: string): string {
  const [, calle, resto] = /^(.*\d)\s+(\D+)$/.exec(titulo) ?? [];
  return resto && zonaConocida(resto) ? calle : titulo;
}

export function leerFichaRetamales(html: string, url: string, inmobiliaria: string): Aviso {
  const clave = claveRetamales(url);
  const documento = parse(html);
  const datos = new Map(
    documento.querySelectorAll(".mylist .info-label").map((nodo) => [
      foldText(nodo.querySelector(".pull-left")?.text ?? "").replace(":", "").trim(),
      textoPlano(nodo.querySelector(".qty")?.innerHTML),
    ]),
  );
  const operacion = foldText(datos.get("listing type") ?? "");
  const titulo = textoPlano(documento.querySelector(".prop-title")?.innerHTML);
  if (!clave || !titulo || !operacion) throw new CambioDeFormato(`La ficha no tiene la forma esperada: ${url}`);

  const venta = /venta/.test(operacion);
  const precio = textoPlano(documento.querySelector(".prop-price")?.innerHTML);
  const descripcion = textoPlano(
    documento.querySelectorAll("h3").find((nodo) => /description|descripci/i.test(nodo.text))?.parentNode?.querySelectorAll("p").map((nodo) => nodo.outerHTML).join(""),
  );
  const texto = foldText(descripcion ?? "");
  // A veces el barrio viene sin nombre de campo, y a veces no viene.
  const barrio = datos.get("barrio") ?? datos.get("") ?? null;
  const mapa = /address:\s*"([^"]*)"/.exec(html)?.[1] ?? null;
  const zona = barrio && zonaConocida(barrio) ? normalizeZone(barrio) : zonaDelMapa(mapa) ?? normalizeZone(barrio);

  // "M2" es el lote en unas fichas y lo construido en otras: se sabe comparando con el lote del texto.
  const m2 = metrosRazonables(datos.get("m2") ?? null);
  const lote = medidasDelLote(descripcion)?.m2 ?? metrosRazonables(/terreno (?:de )?(\d{2,4}) ?m2/.exec(texto)?.[1] ?? null);
  const esLote = m2 !== null && lote !== null && Math.abs(m2 - lote) <= lote * 0.05;
  const cubiertosDelTexto = asNumber(/(\d{2,4}) ?m2 cubiertos|superficie cubierta[^\d.]{0,20}(\d{2,4}) ?m2/.exec(texto)?.slice(1).find(Boolean));
  const cubiertos = metrosRazonables(cubiertosDelTexto) !== null && (esLote || m2 === null) ? cubiertosDelTexto : esLote ? null : m2;
  const terreno = esLote ? m2 : lote;
  const comodidades = documento.querySelectorAll(".additional_features li").map((nodo) => textoPlano(nodo.innerHTML) ?? "").filter(Boolean);
  const terraza = datos.get("terraza m2");
  return {
    ...AVISO_VACIO,
    clave,
    idEnFuente: clave.split(":")[1],
    url,
    operacion: venta ? "venta" : "alquiler",
    tipo: tipoCanonico(datos.get("property type") ?? null),
    titulo,
    ...(venta ? precioDeVenta(precio) : leerPrecio(precio)),
    direccion: sinZona(titulo.replace(/\s+PH$/i, "")),
    ...ubicacion(zona, partidoCanonico(zona)),
    dormitorios: cantidad(datos.get("habitaciones") ?? null),
    banos: cantidad(datos.get("banos") ?? null),
    cochera: datos.get("estacionamiento") ?? null,
    m2Cubiertos: cubiertos,
    m2Terreno: terreno,
    m2Libres: metrosLibres(terreno, cubiertos),
    aptoCredito: /\bno (es )?apto credito/.test(texto) ? "No" : /\bapto credito/.test(texto) ? "Sí" : null,
    estado: comodidades.find((item) => /reciclar|refaccionar|estado/i.test(item)) ?? null,
    reservada: /\breservad/.test(foldText(titulo)) ? "Reservada" : /\bvendid/.test(foldText(titulo)) ? "Vendida" : null,
    descripcion,
    detalles: [...(terraza ? [`Terraza ${terraza} m²`] : []), ...comodidades].join(", ") || null,
    inmobiliaria,
    ficha: true,
  };
}
