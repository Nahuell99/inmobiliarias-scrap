import { parse } from "node-html-parser";
import { foldText } from "../../domain/text.js";
import type { Cliente } from "../cliente.js";
import {
  cantidad,
  coordenadas,
  leerPrecio,
  metrosLibres,
  metrosRazonables,
  separarZona,
  textoPlano,
  tipoCanonico,
  ubicacion,
} from "../normalizar.js";
import { AVISO_VACIO, CambioDeFormato, type Adaptador, type Aviso, type Cobertura, type Fuente, type Tanda } from "../tipos.js";

const MAX_PAGINAS = 60;
/** Códigos del buscador del sitio: casa, PH, dúplex y tríplex. */
const TIPOS = [2, 10, 11, 18];

/** Webs de Mapaprop Gestión (Novo). */
export const mapaprop: Adaptador = {
  id: "mapaprop",
  nombre: "Mapaprop",
  familia: "propia",
  pausaMs: 3000,
  fichas: "faltantes",
  tiposRecorridos: ["Casa", "Chalet", "PH", "Dúplex / Tríplex"],
  detectar: ({ html }) => (/images\.mapaprop\.app|mapaprop\.com\/\?ref=/i.test(html) && /\/buscar\//.test(html) ? 1 : 0),
  clave: claveMapaprop,
  listar,
  async ficha(url, fuente, cliente) {
    const pagina = await cliente.get(url);
    return { aviso: leerFichaMapaprop(pagina.cuerpo, url, fuente.nombre), ref: pagina.ref };
  },
};

export function claveMapaprop(url: string): string | null {
  const { hostname, pathname } = new URL(url);
  const id = /^\/propiedad\/(?:venta|alquiler)[\w-]*-de-[^/]*-(\d+-\d+)\/?$/.exec(pathname)?.[1];
  return id ? `${hostname.replace(/^www\./, "")}:${id}` : null;
}

async function* listar(fuente: Fuente, cliente: Cliente): AsyncGenerator<Tanda, Cobertura> {
  const { origin } = new URL(fuente.web);
  const vistos = new Set<string>();
  for (const tipo of TIPOS) {
    let quedan = true;
    for (let n = 0; quedan && n < MAX_PAGINAS; n += 1) {
      const url = `${origin}/buscar/?operation=1&type=${tipo}&bedrooms=&zone1=&currency=&priceFrom=&priceTo=&view=list&page=${n}`;
      const { cuerpo, ref } = await cliente.get(url);
      const nuevos = leerListadoMapaprop(cuerpo, origin, fuente.nombre).filter((aviso) => !vistos.has(aviso.clave));
      for (const aviso of nuevos) vistos.add(aviso.clave);
      if (nuevos.length > 0) yield { avisos: nuevos, ref };
      quedan = nuevos.length > 0 && new RegExp(`[?&;]page=${n + 1}['"]`).test(cuerpo);
    }
    if (quedan) return { completa: false, motivo: `Hay más de ${MAX_PAGINAS} páginas` };
  }
  if (vistos.size === 0) throw new CambioDeFormato("El buscador no mostró ningún aviso");
  return { completa: true };
}

export function leerListadoMapaprop(html: string, base: string, inmobiliaria: string): Aviso[] {
  const documento = parse(html);
  if (!documento.querySelector(".searchpage-results")) {
    throw new CambioDeFormato("El listado de Mapaprop no tiene la forma esperada");
  }
  // El mismo aviso vuelve a aparecer en el mapa con otro título: vale el primero, que trae la zona.
  const puntos = new Map(
    [...html.matchAll(/lat:\s*(-?[\d.]+),\s*lng:\s*(-?[\d.]+),\s*title:\s*"([^"]*)"[\s\S]*?link:\s*"([^"]+)"/g)].reverse().map(
      ([, lat, lng, titulo, link]) => [link, { lat, lng, titulo }],
    ),
  );
  return documento.querySelectorAll(".searchpage-item").flatMap((tarjeta) => {
    const enlace = tarjeta.querySelector(".title a");
    const href = enlace?.getAttribute("href");
    const url = href && new URL(href, base).href;
    const clave = url && claveMapaprop(url);
    if (!clave) return [];
    const punto = puntos.get(href);
    const fuertes = tarjeta.querySelectorAll(".description strong").map((nodo) => textoPlano(nodo.innerHTML) ?? "");
    return {
      ...AVISO_VACIO,
      clave,
      idEnFuente: clave.split(":")[1],
      url,
      ...encabezado(punto?.titulo ?? null, new URL(url).pathname),
      titulo: textoPlano(enlace!.innerHTML),
      ...leerPrecio(textoPlano(tarjeta.querySelector(".price")?.innerHTML)),
      direccion: fuertes.find((texto) => !texto.includes(":")) ?? null,
      dormitorios: cantidad(fuertes.find((texto) => /^dormitorios:/i.test(texto)) ?? null),
      ...coordenadas(punto?.lat, punto?.lng),
      reservada: tarjeta.querySelector(".search-item-sold")
        ? "Vendida"
        : tarjeta.querySelector(".search-item-reserved") ? "Reservada" : null,
      inmobiliaria,
    } satisfies Aviso;
  });
}

/** "Venta de Casa en Lanús Oeste, Lanús, Buenos Aires, Argentina, " */
function encabezado(titulo: string | null, ruta: string) {
  const partes = /^\s*(\w+)[\w ]* de (.+?) en (.+)$/i.exec(textoPlano(titulo) ?? "");
  const [zona, partido] = (partes?.[3] ?? "").split(",").map((parte) => parte.trim());
  return {
    operacion: /^\/propiedad\/venta/.test(ruta) ? ("venta" as const) : ("alquiler" as const),
    tipo: tipoCanonico(partes?.[2] ?? null),
    // Si la zona es el partido entero, lo que sigue es la provincia.
    ...ubicacion(separarZona(zona).zona, foldText(partido ?? "") === "buenos aires" ? null : partido || null),
  };
}

export function leerFichaMapaprop(html: string, url: string, inmobiliaria: string): Aviso {
  const clave = claveMapaprop(url);
  const documento = parse(html);
  const datos = new Map(
    documento.querySelectorAll("#details td.bold").flatMap((celda) => {
      const valor = textoPlano(celda.nextElementSibling?.innerHTML);
      return valor ? [[foldText(textoPlano(celda.innerHTML) ?? "").replace(/:$/, ""), valor] as const] : [];
    }),
  );
  const resumen = textoPlano(documento.querySelector(".page-property h2")?.innerHTML);
  if (!clave || !resumen || datos.size === 0) {
    throw new CambioDeFormato(`La ficha no tiene la forma esperada: ${url}`);
  }
  const [valor, direccion] = resumen.split("|").map((parte) => parte.trim());
  const dato = (nombre: string) => datos.get(nombre) ?? null;
  const cubiertos = metrosRazonables(dato("superficie cubierta"));
  const terreno = metrosRazonables(dato("superficie total") ?? dato("superficie terreno"));
  return {
    ...AVISO_VACIO,
    clave,
    idEnFuente: clave.split(":")[1],
    url,
    operacion: /^\/propiedad\/venta/.test(new URL(url).pathname) ? "venta" : "alquiler",
    titulo: textoPlano(documento.querySelector(".page-property h1")?.innerHTML),
    ...leerPrecio(valor || null),
    direccion: direccion?.replace(/\s*\(CP \d+\)\s*$/i, "") || null,
    ambientes: cantidad(dato("ambientes")),
    dormitorios: cantidad(dato("dormitorios")),
    banos: cantidad(dato("banos completos")),
    cochera: dato("garage") ?? dato("cochera"),
    antiguedad: cantidad(dato("antiguedad")),
    m2Cubiertos: cubiertos,
    m2Terreno: terreno,
    m2Libres: metrosLibres(terreno, cubiertos),
    estado: dato("estado"),
    descripcion:
      textoPlano(documento.querySelector(".property-description .description p")?.innerHTML)?.replace(/^C[óo]digo \S+ \|\s*/i, "") || null,
    detalles: [...datos].map(([nombre, contenido]) => `${nombre}: ${contenido}`).join(", ") || null,
    ...coordenadas(/var latitude = "(-?[\d.]+)"/.exec(html)?.[1], /var longitude = "(-?[\d.]+)"/.exec(html)?.[1]),
    inmobiliaria,
    ficha: true,
  };
}
