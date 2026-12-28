import { parse, type HTMLElement } from "node-html-parser";
import { mercadoPorId, PRINCIPAL, zonaConocida } from "../../domain/mercados.js";
import { foldText } from "../../domain/text.js";
import { RespuestaInvalida, type Cliente } from "../cliente.js";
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

const POR_PAGINA = 12;
/** Categorías de vivienda en venta. El resto (locales, galpones, alquileres) no interesa. */
const CATEGORIA = /^\/(?:casas|chalets?|ph|casas-ph|duplex|triplex|casas?-para-2-familias)-venta-([a-z0-9-]+?)(?:-partido)?\/?$/;

/**
 * Webs de Argencasas. La paginación vive en /motor/, que robots.txt no permite: de cada
 * categoría se leen los 12 avisos que publica y los demás conocidos se revisan uno por uno.
 */
export const argencasas: Adaptador = {
  id: "argencasas",
  nombre: "Argencasas",
  pausaMs: 3000,
  fichas: "faltantes",
  tiposRecorridos: [],
  revisaConocidos: true,
  detectar: ({ html }) =>
    /argencasas/i.test(html) && /propiedad-[\w-]+-\d+-\d+|(?:casas|departamentos)-venta/i.test(html) ? 1 : 0,
  clave: claveArgencasas,
  listar,
  async ficha(url, fuente, cliente) {
    const pagina = await cliente.get(url);
    return { aviso: leerFichaArgencasas(pagina.cuerpo, url, fuente.nombre), ref: pagina.ref };
  },
};

export function claveArgencasas(url: string): string | null {
  const { hostname, pathname } = new URL(url);
  const id = /^\/propiedad-[\w-]*?-(\d+-\d+)\/?$/.exec(pathname)?.[1];
  return id ? `${hostname.replace(/^www\./, "")}:${id}` : null;
}

async function* listar(fuente: Fuente, cliente: Cliente): AsyncGenerator<Tanda, Cobertura> {
  const { origin } = new URL(fuente.web);
  const { partido } = mercadoPorId(fuente.market_id) ?? PRINCIPAL;
  const categorias = await categoriasDelSitio(origin, foldText(partido).replaceAll(" ", "-"), cliente);
  const vistos = new Set<string>();
  const cortadas: string[] = [];
  for (const url of categorias) {
    let pagina;
    try {
      pagina = await cliente.get(url);
    } catch (error) {
      if (error instanceof RespuestaInvalida && error.status === 404) continue; // Categoría sin avisos.
      throw error;
    }
    const avisos = leerListadoArgencasas(pagina.cuerpo, origin, fuente.nombre);
    if (avisos.length >= POR_PAGINA && totalPublicado(pagina.cuerpo) !== avisos.length) cortadas.push(new URL(url).pathname.slice(1));
    const nuevos = avisos.filter((aviso) => !vistos.has(aviso.clave));
    for (const aviso of nuevos) vistos.add(aviso.clave);
    if (nuevos.length > 0) yield { avisos: nuevos, ref: pagina.ref };
  }
  if (vistos.size === 0) throw new CambioDeFormato("Ninguna categoría de Argencasas mostró avisos");
  return cortadas.length === 0
    ? { completa: true }
    : {
        completa: false,
        motivo: `Muestra ${POR_PAGINA} avisos por categoría y robots.txt no permite pedir más (${cortadas.join(", ")}). Los conocidos se revisan uno por uno`,
      };
}

async function categoriasDelSitio(origin: string, partido: string, cliente: Cliente): Promise<string[]> {
  let mapa = "";
  try {
    mapa = (await cliente.get(`${origin}/sitemap.xml.gz`)).cuerpo;
  } catch (error) {
    if (!(error instanceof RespuestaInvalida)) throw error;
  }
  // Las páginas del partido entero no siempre están en el mapa del sitio.
  const fijas = ["casas", "ph"].map((tipo) => `${origin}/${tipo}-venta-${partido}-partido`);
  return [...new Set([...fijas, ...categoriasDelMapa(mapa)])];
}

export function categoriasDelMapa(xml: string): string[] {
  const urls = [...xml.matchAll(/<loc>\s*([^<\s]+)/g)].map((match) => match[1]);
  return [...new Set(urls.filter((url) => URL.canParse(url) && enMercado(CATEGORIA.exec(new URL(url).pathname)?.[1] ?? "")))];
}

/** "lanus-oeste", "gerli-este" */
function enMercado(lugar: string): boolean {
  const zona = lugar.replaceAll("-", " ");
  return zonaConocida(zona) !== null || zonaConocida(zona.replace(/ (este|oeste)$/, "")) !== null;
}

/** "19 Casas en venta en Lanus". No todas las plantillas lo dicen. */
function totalPublicado(html: string): number | null {
  return cantidad(/^\d+(?= )/.exec(textoPlano(parse(html).querySelector("h1.title-result")?.innerHTML) ?? "")?.[0] ?? null);
}

/** Hay dos plantillas en uso: tarjetas en `section.card` o filas con `.titulo_ficha`. */
export function leerListadoArgencasas(html: string, base: string, inmobiliaria: string): Aviso[] {
  const documento = parse(html);
  const filas = documento.querySelectorAll(".titulo_ficha").flatMap((titulo) => titulo.closest("[id]") ?? []);
  const tarjetas = [...documento.querySelectorAll("section.card"), ...filas];
  if (tarjetas.length === 0 && (!/argencasas/i.test(html) || /href="\/propiedad-[\w-]+-\d+-\d+"/.test(html))) {
    throw new CambioDeFormato("La categoría de Argencasas no tiene la forma esperada");
  }
  return tarjetas.flatMap((tarjeta) => {
    const href = tarjeta.querySelector('a[href*="propiedad-"]')?.getAttribute("href");
    if (!href) return [];
    const url = new URL(href, base).href;
    const clave = claveArgencasas(url);
    if (!clave) return [];
    const titulo = textoPlano((tarjeta.querySelector("figcaption") ?? tarjeta.querySelector(".titulo_ficha"))?.innerHTML);
    const datos = new Map(
      tarjeta.querySelectorAll(".name-icon").map((nodo) => {
        const [nombre, valor] = nodo.querySelectorAll("span").map((span) => textoPlano(span.innerHTML) ?? "");
        return [foldText(nombre), valor];
      }),
    );
    return {
      ...AVISO_VACIO,
      clave,
      idEnFuente: clave.split(":")[1],
      url,
      ...encabezado(titulo),
      titulo,
      ...leerPrecio(textoPlano((tarjeta.querySelector(".price span") ?? tarjeta.querySelector(".precio"))?.innerHTML)),
      direccion: textoPlano(tarjeta.querySelector("direccion")?.innerHTML) ?? calleDeLaFila(tarjeta),
      dormitorios: cantidad(datos.get("dormitorios") ?? null),
      banos: cantidad(datos.get("banos") ?? null),
      ...medidasDeLaFila(tarjeta),
      inmobiliaria,
    } satisfies Aviso;
  });
}

/** "Hector Noya al 2800 - Lanus Oeste" */
function calleDeLaFila(fila: HTMLElement): string | null {
  return textoPlano(fila.querySelector(".direccion")?.innerHTML)?.replace(/\s+-\s+[^-]*$/, "") || null;
}

/** "4 ambientes, 3 dormitorios, 2 baños, total 225 m², cubierta 100 m²" */
function medidasDeLaFila(fila: HTMLElement): Partial<Aviso> {
  const texto = foldText(textoPlano(fila.querySelector(".variables")?.innerHTML) ?? "");
  if (!texto) return {};
  const dato = (patron: RegExp) => patron.exec(texto)?.[1] ?? null;
  const m2Cubiertos = metrosRazonables(dato(/cubierta ([\d.,]+)/));
  const m2Terreno = metrosRazonables(dato(/total ([\d.,]+)/));
  return {
    ambientes: cantidad(dato(/(\d+) ambientes?/)),
    dormitorios: cantidad(dato(/(\d+) dormitorios?/)),
    banos: cantidad(dato(/(\d+) banos?/)),
    m2Cubiertos,
    m2Terreno,
    m2Libres: metrosLibres(m2Terreno, m2Cubiertos),
  };
}

/** "Casa PH venta Lanus Este" */
function encabezado(titulo: string | null, partido: string | null = null) {
  const partes = /^(.*?)\s+(?:en\s+)?(venta|alquiler)\s+(?:en\s+)?(.+)$/i.exec(titulo ?? "");
  return {
    operacion: /venta/i.test(partes?.[2] ?? "") ? "venta" as const : partes ? "alquiler" as const : "otra" as const,
    tipo: tipoCanonico(partes?.[1] ?? null),
    ...ubicacion(separarZona(partes?.[3] ?? null).zona, partido),
  };
}

export function leerFichaArgencasas(html: string, url: string, inmobiliaria: string): Aviso {
  const clave = claveArgencasas(url);
  const documento = parse(html);
  const titulo = textoPlano(documento.querySelector("h1")?.innerHTML);
  const pares = documento.querySelectorAll("ul").flatMap((lista) => {
    const nombre = textoPlano(lista.querySelector("li.nombre")?.innerHTML);
    const valor = textoPlano(lista.querySelector("li.cantidad")?.innerHTML);
    return nombre ? [{ nombre, valor }] : [];
  });
  if (!clave || !titulo || pares.length === 0) {
    throw new CambioDeFormato(`La ficha no tiene la forma esperada: ${url}`);
  }
  const dato = (nombre: string) => pares.find((par) => foldText(par.nombre) === nombre)?.valor ?? null;
  const marcado = html.slice(Math.max(0, html.indexOf('"RealEstateListing"')));
  const campo = (nombre: string) => new RegExp(`"${nombre}"\\s*:\\s*"([^"]*)"`).exec(marcado)?.[1] || null;
  const valor = campo("price");
  const cubiertos = metrosRazonables(dato("sup cubierta"));
  const terreno = metrosRazonables(dato("sup total"));
  const credito = pares.find((par) => foldText(par.nombre) === "apto credito");
  const cochera = dato("cochera");
  const punto = /latitud=(-?[\d.]+),\s*longitud=(-?[\d.]+)/.exec(html);
  return {
    ...AVISO_VACIO,
    clave,
    idEnFuente: clave.split(":")[1],
    url,
    ...encabezado(titulo, /venta-([a-z-]+)-partido"/.exec(html)?.[1].replaceAll("-", " ") ?? null),
    titulo,
    ...leerPrecio(valor && `${campo("priceCurrency") ?? "$"} ${valor}`),
    direccion: textoPlano(campo("streetAddress")),
    ambientes: cantidad(dato("ambientes")),
    dormitorios: cantidad(dato("dormitorios")),
    banos: cantidad(dato("banos")),
    cochera: cochera && !/^(no|0|sin)\b/i.test(cochera) ? cochera : null,
    antiguedad: cantidad(dato("anos")),
    m2Cubiertos: cubiertos,
    m2Terreno: terreno,
    m2Libres: metrosLibres(terreno, cubiertos),
    aptoCredito: credito === undefined ? null : /^no\b/i.test(credito.valor ?? "") ? "No" : "Sí", // Suele venir marcado, sin valor.
    estado: dato("estado"),
    descripcion: textoPlano(documento.querySelector("article.observaciones p")?.innerHTML),
    detalles: pares.map(({ nombre, valor }) => (valor ? `${nombre}: ${valor}` : nombre)).join(", ") || null,
    ...coordenadas(punto?.[1], punto?.[2]),
    inmobiliaria,
    ficha: true,
  };
}
