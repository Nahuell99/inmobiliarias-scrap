import { parse } from "node-html-parser";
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

const MAX_PAGINAS = 40;
const TIPOS = ["casa", "ph"];

/** WordPress con el tema Houzez y las secciones en castellano (Villalba Hnos.). */
export const houzez: Adaptador = {
  id: "houzez",
  nombre: "Houzez",
  familia: "propia",
  pausaMs: 3000,
  fichas: "faltantes",
  tiposRecorridos: ["Casa", "PH"],
  detectar: ({ html }) => {
    if (!/themes\/houzez/i.test(html)) return 0;
    // El tema se adapta mucho: sin estas secciones hay que mirarla a mano.
    return /\/tipo-propiedad\/casa/i.test(html) && /\/propiedad\/\d+_/.test(html) ? 1 : 0.3;
  },
  clave: claveHouzez,
  listar,
  async ficha(url, fuente, cliente) {
    const pagina = await cliente.get(url);
    return { aviso: leerFichaHouzez(pagina.cuerpo, url, fuente.nombre), ref: pagina.ref };
  },
};

export function claveHouzez(url: string): string | null {
  const { hostname, pathname } = new URL(url);
  const id = /^\/propiedad\/(\d+)_/.exec(pathname)?.[1];
  return id ? `${hostname.replace(/^www\./, "")}:${id}` : null;
}

async function* listar(fuente: Fuente, cliente: Cliente): AsyncGenerator<Tanda, Cobertura> {
  const { origin } = new URL(fuente.web);
  const vistos = new Set<string>();
  for (const tipo of TIPOS) {
    const base = `${origin}/tipo-propiedad/${tipo}/`;
    let quedan = true;
    for (let n = 1; quedan && n <= MAX_PAGINAS; n += 1) {
      let pagina;
      try {
        pagina = await cliente.get(n === 1 ? base : `${base}page/${n}/`);
      } catch (error) {
        // Sin avisos de ese tipo, o la página que sigue a la última.
        if (!(error instanceof RespuestaInvalida && error.status === 404)) throw error;
        quedan = false;
        break;
      }
      const nuevos = leerListadoHouzez(pagina.cuerpo, base, fuente.nombre).filter((aviso) => !vistos.has(aviso.clave));
      for (const aviso of nuevos) vistos.add(aviso.clave);
      if (nuevos.length > 0) yield { avisos: nuevos, ref: pagina.ref };
      quedan = pagina.cuerpo.includes(`/page/${n + 1}/`);
    }
    if (quedan) return { completa: false, motivo: `${tipo}: hay más de ${MAX_PAGINAS} páginas` };
  }
  if (vistos.size === 0) throw new CambioDeFormato("El listado no mostró ningún aviso");
  return { completa: true };
}

export function leerListadoHouzez(html: string, base: string, inmobiliaria: string): Aviso[] {
  return parse(html)
    .querySelectorAll(".item-listing-wrap")
    .flatMap((tarjeta) => {
      const enlace = tarjeta.querySelector(".item-title a");
      const url = enlace && new URL(enlace.getAttribute("href") ?? "", base).href;
      const clave = url && claveHouzez(url);
      if (!clave) return [];
      const dato = (clase: string) => textoPlano(tarjeta.querySelector(`.${clase} .hz-figure`)?.innerHTML);
      const etiquetas = foldText(tarjeta.querySelectorAll(".label-status").map((nodo) => nodo.text).join(" "));
      return {
        ...AVISO_VACIO,
        clave,
        idEnFuente: clave.split(":")[1],
        url,
        operacion: operacionDe(etiquetas),
        tipo: tipoCanonico(textoPlano(tarjeta.querySelector(".h-type")?.innerHTML)),
        titulo: textoPlano(enlace.innerHTML),
        ...leerPrecio(textoPlano(tarjeta.querySelector(".item-price")?.innerHTML)),
        ...lugar(textoPlano(tarjeta.querySelector(".item-address")?.innerHTML)),
        dormitorios: cantidad(dato("h-beds")),
        banos: cantidad(dato("h-baths")),
        reservada: disponibilidad(etiquetas),
        inmobiliaria,
      } satisfies Aviso;
    });
}

function operacionDe(texto: string): Aviso["operacion"] {
  if (/alquiler/.test(texto) && !/venta/.test(texto)) return "alquiler";
  return "venta";
}

function disponibilidad(texto: string): string | null {
  if (/vendid/.test(texto)) return "Vendida";
  return /reservad/.test(texto) ? "Reservada" : null;
}

/** "Gral. Rondeau 1166, Monte Grande, Esteban Echeverría" */
function lugar(texto: string | null) {
  const partes = (texto ?? "").split(",").map((parte) => parte.trim()).filter(Boolean);
  if (partes.length < 3) {
    const { direccion, zona } = separarZona(texto);
    return { direccion, ...ubicacion(zona, null) };
  }
  return {
    direccion: partes.slice(0, -2).join(", "),
    ...ubicacion(separarZona(partes.at(-2)!).zona, partes.at(-1)!),
  };
}

export function leerFichaHouzez(html: string, url: string, inmobiliaria: string): Aviso {
  const clave = claveHouzez(url);
  const documento = parse(html);
  const datos = new Map(
    documento.querySelectorAll(".detail-wrap li, .property-address-wrap li").flatMap((fila) => {
      const nombre = textoPlano(fila.querySelector("strong")?.innerHTML);
      const valor = textoPlano(fila.querySelector("span")?.innerHTML);
      return nombre && valor ? [[foldText(nombre).replace(/:$/, ""), valor] as const] : [];
    }),
  );
  if (!clave || datos.size === 0) throw new CambioDeFormato(`La ficha no tiene la forma esperada: ${url}`);
  const dato = (...nombres: string[]) => nombres.map((nombre) => datos.get(nombre)).find(Boolean) ?? null;
  const cubiertos = metrosRazonables(dato("sup. cubierta"));
  const terreno = metrosRazonables(dato("sup. total", "sup. terreno"));
  const estado = foldText(dato("estado") ?? "");
  const punto = /maps\.google\.com\/\?q=(-?[\d.]+),(-?[\d.]+)/.exec(html);
  const caracteristicas = documento.querySelectorAll(".property-features-wrap li").map((nodo) => textoPlano(nodo.innerHTML) ?? "");
  const zona = separarZona(dato("localidad o barrio", "ciudad")).zona;
  return {
    ...AVISO_VACIO,
    clave,
    idEnFuente: clave.split(":")[1],
    url,
    operacion: operacionDe(estado),
    tipo: tipoCanonico(dato("tipo")),
    titulo: textoPlano(documento.querySelector("h1")?.innerHTML),
    ...leerPrecio(dato("precio")),
    direccion: dato("direccion"),
    // La ciudad es el partido: "Lanús" con localidad "Lanús Este".
    ...ubicacion(zona, dato("ciudad")),
    ambientes: cantidad(dato("ambientes")),
    dormitorios: cantidad(dato("dormitorios", "dormitorio")),
    banos: cantidad(dato("banos", "bano")),
    cochera: cantidad(dato("cochera", "cocheras"))?.toString() ?? null,
    antiguedad: cantidad(dato("antiguedad")),
    m2Cubiertos: cubiertos,
    m2Terreno: terreno,
    m2Libres: metrosLibres(terreno, cubiertos),
    reservada: disponibilidad(estado),
    aptoCredito: caracteristicas.some((texto) => /^apto credito/.test(foldText(texto))) ? "Sí" : null,
    descripcion: textoPlano(documento.querySelector(".property-description-wrap .block-content-wrap")?.innerHTML),
    detalles: caracteristicas.filter(Boolean).join(", ") || null,
    ...coordenadas(punto?.[1], punto?.[2]),
    inmobiliaria,
    ficha: true,
  };
}
