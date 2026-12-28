import { parse, type HTMLElement } from "node-html-parser";
import { normalizeZone } from "../../domain/normalize.js";
import { foldText } from "../../domain/text.js";
import { RespuestaInvalida, type Cliente } from "../cliente.js";
import {
  cantidad,
  coordenadas,
  leerPrecio,
  metrosLibres,
  metrosRazonables,
  partidoDe,
  precioRazonable,
  textoPlano,
  tipoCanonico,
} from "../normalizar.js";
import { AVISO_VACIO, CambioDeFormato, type Adaptador, type Aviso, type Cobertura, type Fuente, type Tanda } from "../tipos.js";

const LISTADOS = ["casas-en-venta", "ph-en-venta"];
const MAX_PAGINAS = 60;

export const xintel: Adaptador = {
  id: "xintel",
  nombre: "Xintel",
  pausaMs: 4000,
  fichas: "faltantes",
  tiposRecorridos: ["Casa", "PH"],
  detectar: ({ html }) => {
    if (/provisto por\s*(<[^>]*>\s*)*xintel/i.test(html)) return /-ficha-[a-z]{2,4}\d+/i.test(html) ? 1 : 0.6;
    return /xintel(api)?\.com\.ar/i.test(html) ? 0.5 : 0;
  },
  clave: claveXintel,
  listar,
  async ficha(url, fuente, cliente) {
    const pagina = await cliente.get(url);
    return { aviso: leerFichaXintel(pagina.cuerpo, url, fuente.nombre), ref: pagina.ref };
  },
};

export function claveXintel(url: string): string | null {
  const { hostname, pathname } = new URL(url);
  const id = /-ficha-([a-z]{2,4}\d+)\/?$/i.exec(pathname)?.[1];
  return id ? `${hostname.replace(/^www\./, "")}:${id.toLowerCase()}` : null;
}

async function* listar(fuente: Fuente, cliente: Cliente): AsyncGenerator<Tanda, Cobertura> {
  const origen = new URL(fuente.web).origin;
  // El catálogo que baja el propio sitio trae todo junto, con las unidades de cada edificio.
  try {
    const catalogo = await cliente.get(`${origen}/datos/propiedades.json`);
    yield { avisos: leerCatalogoXintel(catalogo.cuerpo, origen, fuente.nombre), ref: catalogo.ref };
    return { completa: true };
  } catch (error) {
    if (!(error instanceof RespuestaInvalida || error instanceof CambioDeFormato)) throw error;
  }

  const faltantes: string[] = [];
  for (const listado of LISTADOS) {
    const vistos = new Set<string>();
    let total = 0;
    for (let n = 1; n <= MAX_PAGINAS; n += 1) {
      const url = `${origen}/${listado}${n > 1 ? `?pagina=${n}` : ""}`;
      const pagina = await cliente.get(url);
      const leido = leerListadoXintel(pagina.cuerpo, url, fuente.nombre);
      total = leido.total;
      const nuevos = leido.avisos.filter((aviso) => !vistos.has(aviso.clave));
      for (const aviso of nuevos) vistos.add(aviso.clave);
      yield { avisos: nuevos, ref: pagina.ref };
      if (nuevos.length === 0 || vistos.size >= total) break;
    }
    // Una tarjeta de edificio agrupa varias unidades y no enlaza a ninguna: esas quedan sin ver.
    if (vistos.size < total) faltantes.push(`${listado}: ${vistos.size} de ${total}`);
  }
  return faltantes.length === 0
    ? { completa: true }
    : { completa: false, motivo: `Listado incompleto (${faltantes.join(", ")})` };
}

type Propiedad = {
  id: string;
  tipo: string;
  dir?: string;
  zona?: string;
  venta?: { precio?: number; mon?: string } | null;
  amb?: number;
  dorm?: number;
  banos?: number;
  sup?: number;
  cub?: number;
  coch?: number;
  reservada?: boolean;
  credito?: boolean;
  lat?: number;
  lng?: number;
  titulo?: string;
  url: string;
};

export function leerCatalogoXintel(json: string, base: string, inmobiliaria: string): Aviso[] {
  let propiedades: Propiedad[] | undefined;
  try {
    propiedades = (JSON.parse(json) as { propiedades?: Propiedad[] }).propiedades;
  } catch {
    // Cae al error de abajo.
  }
  if (!Array.isArray(propiedades) || propiedades.length === 0) {
    throw new CambioDeFormato("El catálogo de Xintel no tiene la forma esperada");
  }
  const avisos = propiedades.flatMap((propiedad) => dePropiedad(propiedad, base, inmobiliaria) ?? []);
  if (avisos.length === 0) throw new CambioDeFormato("El catálogo de Xintel no trae casas en venta");
  return avisos;
}

function dePropiedad(propiedad: Propiedad, base: string, inmobiliaria: string): Aviso | null {
  const { venta } = propiedad;
  const tipo = tipoCanonico(propiedad.tipo);
  if (!venta || !tipo || !propiedad.url) return null;
  const url = new URL(propiedad.url, base).href;
  const clave = claveXintel(url);
  if (!clave) return null;
  const zona = normalizeZone(propiedad.zona?.replace(/ \(otros barrios\)$/, ""));
  const cubiertos = metrosRazonables(propiedad.cub || null);
  const terreno = metrosRazonables(propiedad.sup || null);
  return {
    ...AVISO_VACIO,
    clave,
    idEnFuente: clave.split(":")[1].toUpperCase(),
    url,
    tipo,
    titulo: textoPlano(propiedad.titulo),
    precio: venta.mon === "USD" ? precioRazonable(venta.precio ?? null) : null,
    moneda: venta.mon ?? null,
    precioTexto: venta.precio ? `${venta.mon} ${venta.precio}` : null,
    direccion: textoPlano(propiedad.dir),
    zona,
    partido: partidoDe(zona),
    m2Cubiertos: cubiertos,
    m2Terreno: terreno,
    m2Libres: metrosLibres(terreno, cubiertos),
    ambientes: cantidad(propiedad.amb || null),
    dormitorios: cantidad(propiedad.dorm || null),
    banos: cantidad(propiedad.banos || null),
    cochera: cantidad(propiedad.coch || null)?.toString() ?? null,
    aptoCredito: propiedad.credito ? "Sí" : null,
    reservada: propiedad.reservada ? "Reservada" : null,
    ...coordenadas(propiedad.lat, propiedad.lng),
    inmobiliaria,
  };
}

export function leerListadoXintel(html: string, base: string, inmobiliaria: string) {
  const documento = parse(html);
  const tarjetas = documento.querySelectorAll("#grilla article.tarjeta");
  const total = Number(/Mostrando\s+\d+\s+a\s+\d+\s+de\s+(\d+)/i.exec(html)?.[1] ?? tarjetas.length);
  if (!documento.querySelector("#grilla")) {
    throw new CambioDeFormato("El listado de Xintel no tiene la forma esperada");
  }
  const avisos = tarjetas.flatMap((tarjeta) => aTarjeta(tarjeta, base, inmobiliaria) ?? []);
  if (tarjetas.length > 0 && avisos.length === 0) {
    throw new CambioDeFormato("Las tarjetas de Xintel no tienen la forma esperada");
  }
  return { avisos, total };
}

function aTarjeta(tarjeta: HTMLElement, base: string, inmobiliaria: string): Aviso | null {
  const href = tarjeta.querySelector("a.t-link")?.getAttribute("href");
  const url = href ? new URL(href, base).href : null;
  const clave = url ? claveXintel(url) : null;
  if (!url || !clave) return null;
  const texto = (selector: string) => textoPlano(tarjeta.querySelector(selector)?.innerHTML);
  const datos = tarjeta.querySelectorAll(".datos > span").map((nodo) => foldText(nodo.text)).join(" · ");
  const etiquetas = foldText(tarjeta.querySelector(".ets")?.text ?? "");
  const tipo = foldText(texto(".tipo") ?? "");
  const zona = normalizeZone(texto(".chip.ubic"));
  const cubiertos = metrosRazonables(/([\d.,]+) m² cub/.exec(datos)?.[1] ?? null);
  const terreno = metrosRazonables(/([\d.,]+) m² tot/.exec(datos)?.[1] ?? null);
  return {
    ...AVISO_VACIO,
    clave,
    idEnFuente: clave.split(":")[1].toUpperCase(),
    url,
    operacion: tipo.includes("venta") ? "venta" : tipo.includes("alquiler") ? "alquiler" : "otra",
    tipo: tipoCanonico(tipo),
    ...leerPrecio(texto(".precio")),
    direccion: texto(".dir"),
    zona,
    partido: partidoDe(zona),
    m2Cubiertos: cubiertos,
    m2Terreno: terreno,
    m2Libres: metrosLibres(terreno, cubiertos),
    ambientes: cantidad(/(\d+) amb/.exec(datos)?.[1] ?? null),
    dormitorios: cantidad(/(\d+) dorm/.exec(datos)?.[1] ?? null),
    banos: cantidad(/(\d+) ba[nñ]o/.exec(datos)?.[1] ?? null),
    cochera: cantidad(/(\d+) cochera/.exec(datos)?.[1] ?? null)?.toString() ?? null,
    aptoCredito: etiquetas.includes("apto credito") ? "Sí" : null,
    reservada: /reservad/.test(etiquetas) ? "Reservada" : null,
    inmobiliaria,
  };
}

type Inmueble = {
  name?: string;
  address?: { streetAddress?: string; addressLocality?: string };
  geo?: { latitude?: number; longitude?: number };
  numberOfRooms?: number;
  numberOfBedrooms?: number;
  numberOfBathroomsTotal?: number;
};
type Listado = {
  "@type"?: string;
  name?: string;
  description?: string;
  about?: Inmueble;
  offers?: { price?: number; priceCurrency?: string };
};

export function leerFichaXintel(html: string, url: string, inmobiliaria: string): Aviso {
  const clave = claveXintel(url);
  const documento = parse(html);
  const datos = datosEstructurados(documento);
  if (!clave || !datos?.about) throw new CambioDeFormato(`La ficha no tiene la forma esperada: ${url}`);

  const { about, offers } = datos;
  const detalle = new Map(
    documento.querySelectorAll("dl.detalles > div").map((fila) => [
      foldText(fila.querySelector("dt")?.text ?? ""),
      textoPlano(fila.querySelector("dd")?.innerHTML),
    ]),
  );
  const titulo = textoPlano(documento.querySelector("h1")?.innerHTML);
  const etiquetas = foldText(documento.querySelector(".etiquetas")?.text ?? "");
  const cocheras = documento
    .querySelectorAll(".datos4 > div")
    .map((nodo) => foldText(nodo.text))
    .find((texto) => texto.includes("cochera"));
  const cubiertos = metrosRazonables(detalle.get("superficie cubierta") ?? null);
  const terreno = metrosRazonables(
    detalle.get("superficie total") ?? detalle.get("superficie terreno") ?? null,
  );
  const zona = normalizeZone(about.address?.addressLocality);
  const operacion = foldText(titulo ?? "");
  return {
    ...AVISO_VACIO,
    clave,
    idEnFuente: clave.split(":")[1].toUpperCase(),
    url,
    operacion: operacion.includes("venta") ? "venta" : operacion.includes("alquiler") ? "alquiler" : "otra",
    tipo: tipoCanonico(titulo),
    titulo,
    precio: offers?.priceCurrency === "USD" ? precioRazonable(offers.price ?? null) : null,
    moneda: offers?.priceCurrency ?? null,
    precioTexto: textoPlano(documento.querySelector(".pr")?.innerHTML),
    direccion: textoPlano(about.address?.streetAddress),
    zona,
    partido: partidoDe(zona),
    m2Cubiertos: cubiertos,
    m2Terreno: terreno,
    m2Libres: metrosRazonables(detalle.get("superficie libre") ?? null) ?? metrosLibres(terreno, cubiertos),
    ambientes: cantidad(about.numberOfRooms),
    dormitorios: cantidad(about.numberOfBedrooms),
    banos: cantidad(about.numberOfBathroomsTotal),
    cochera: cantidad(cocheras ?? null)?.toString() ?? null,
    antiguedad: cantidad(detalle.get("antiguedad") ?? null),
    aptoCredito: etiquetas.includes("apto credito") ? "Sí" : null,
    reservada: /reservad/.test(etiquetas) ? "Reservada" : null,
    estado: detalle.get("estado") ?? null,
    descripcion: textoPlano(documento.querySelector("#desc")?.innerHTML) ?? textoPlano(datos.description),
    detalles: documento.querySelectorAll(".car-lista li").map((nodo) => nodo.text.trim()).join(", ") || null,
    ...coordenadas(about.geo?.latitude, about.geo?.longitude),
    inmobiliaria,
    ficha: true,
  };
}

function datosEstructurados(documento: HTMLElement): Listado | null {
  for (const script of documento.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      const datos = JSON.parse(script.innerHTML) as { "@graph"?: Listado[] } & Listado;
      const encontrado = (datos["@graph"] ?? [datos]).find((item) => item["@type"] === "RealEstateListing");
      if (encontrado) return encontrado;
    } catch {
      // Un bloque con JSON roto no impide leer los demás.
    }
  }
  return null;
}
