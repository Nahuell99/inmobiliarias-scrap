import { parse } from "node-html-parser";
import { foldText } from "../../domain/text.js";
import type { Cliente } from "../cliente.js";
import {
  cantidad,
  coordenadas,
  leerPrecio,
  metrosLibres,
  metrosRazonables,
  partidoDe,
  separarZona,
  textoPlano,
  tipoCanonico,
} from "../normalizar.js";
import { AVISO_VACIO, CambioDeFormato, type Adaptador, type Aviso, type Cobertura, type Fuente, type Tanda } from "../tipos.js";

const MAX_PAGINAS = 150;

/** La plataforma tiene tres plantillas en uso (3, 4 y 5) con los mismos datos y otras clases. */
const TARJETA = {
  lugar: ".card__location, .direccion, .card-prop__location-text",
  titulo: ".card__title, .titulo, .card-prop__title",
  precio: ".prices, .precio .actual, .card-prop__price",
  etiquetas:
    ".tags__item, .tags li, .categorias li, .card-prop__details-item, .card-prop__tag, .card-prop__state-text, .card-prop__financialconditions-item",
  datos: ".card__highlights__tooltip, .caracteristicas li, .card-prop__features > span",
};
const FICHA = {
  datos:
    "#caracteristicas .highlights__text, #comodidades .highlights__text, section#caracteristicas li, section#comodidades li, #highlightsFicha .highlights__item-text, .prop-details__feature-text, .amenities__text",
  operacion: ".ficha__prices__text, #precio h2, .price__label-text",
  precio: ".ficha__prices .prices, #precio .actual, .price__value",
  descripcion: ".ficha__info__text, #acercade, .prop-details__description",
};

export const buscadorprop: Adaptador = {
  id: "buscadorprop",
  nombre: "BuscadorProp",
  pausaMs: 3000,
  fichas: "faltantes",
  tiposRecorridos: null,
  detectar: ({ html }) => {
    // Un link a BuscadorProp o una foto de su servidor no alcanza: importa la plantilla.
    if (/staticbp\.com/i.test(html) && /\/build\/templates\/Template\d/i.test(html)) return 1;
    return 0;
  },
  clave: claveBuscadorProp,
  listar,
  async ficha(url, fuente, cliente) {
    const pagina = await cliente.get(url);
    return { aviso: leerFichaBuscadorProp(pagina.cuerpo, url, fuente.nombre), ref: pagina.ref };
  },
};

export function claveBuscadorProp(url: string): string | null {
  const { hostname, pathname } = new URL(url);
  const id = /^\/propiedad\/(\d+)\/?$/.exec(pathname)?.[1];
  return id ? `${hostname.replace(/^www\./, "")}:${id}` : null;
}

/** La primera página es HTML. Las siguientes son las que pide el sitio al bajar: un JSON con tarjetas. */
async function* listar(fuente: Fuente, cliente: Cliente): AsyncGenerator<Tanda, Cobertura> {
  const base = `${new URL(fuente.web).origin}/propiedades/venta`;
  const primera = await cliente.get(base);
  const { avisos, total, paginas } = leerListadoBuscadorProp(primera.cuerpo, base, fuente.nombre);
  const vistos = new Set(avisos.map((aviso) => aviso.clave));
  yield { avisos, ref: primera.ref };

  for (let n = 2; n <= Math.min(paginas, MAX_PAGINAS); n += 1) {
    const pagina = await cliente.get(`${base}?infinito=1&pagina=${n}`);
    const tarjetas = leerTarjetas(tarjetasDeJson(pagina.cuerpo), base, fuente.nombre);
    const nuevos = tarjetas.filter((aviso) => !vistos.has(aviso.clave));
    for (const aviso of nuevos) vistos.add(aviso.clave);
    yield { avisos: nuevos, ref: pagina.ref };
  }
  return vistos.size >= total * 0.98
    ? { completa: true }
    : { completa: false, motivo: `El sitio anuncia ${total} avisos y se vieron ${vistos.size}` };
}

export function tarjetasDeJson(cuerpo: string): string {
  try {
    const partes: unknown = JSON.parse(cuerpo);
    if (Array.isArray(partes)) return partes.join("");
  } catch {
    // Cae al error de abajo.
  }
  throw new CambioDeFormato("La paginación de BuscadorProp no devolvió las tarjetas esperadas");
}

export function leerListadoBuscadorProp(html: string, base: string, inmobiliaria: string) {
  const total = cantidadTotal(html);
  const avisos = leerTarjetas(html, base, inmobiliaria);
  if (total === null || (total > 0 && avisos.length === 0)) {
    throw new CambioDeFormato("El listado de BuscadorProp no tiene la forma esperada");
  }
  const paginas = Number(/pageTotal\s*=\s*parseInt\("(\d+)"\)/.exec(html)?.[1] ?? 1);
  return { avisos, total, paginas };
}

/** Null si no se pudo leer. Nunca supone cero: daría de baja todos los avisos. */
function cantidadTotal(html: string): number | null {
  const match = /Se encontr(?:aron|ó)\s+(?:<\w+>\s*)?([\d.]+)\s+resultado/i.exec(html);
  return match ? Number(match[1].replaceAll(".", "")) : null;
}

export function leerTarjetas(html: string, base: string, inmobiliaria: string): Aviso[] {
  return parse(html)
    .querySelectorAll('a[href*="/propiedad/"]')
    .flatMap((tarjeta) => {
      if (!tarjeta.querySelector(TARJETA.lugar)) return [];
      const url = new URL(tarjeta.getAttribute("href")!, base).href;
      const clave = claveBuscadorProp(url);
      if (!clave) return [];
      const etiquetas = tarjeta
        .querySelectorAll(TARJETA.etiquetas)
        .map((item) => textoPlano(item.innerHTML) ?? "");
      const plegadas = etiquetas.map(foldText);
      const datos = tarjeta.querySelectorAll(TARJETA.datos).map((item) => foldText(item.text));
      return {
        ...AVISO_VACIO,
        clave,
        idEnFuente: clave.split(":")[1],
        url,
        operacion: operacionDe(plegadas),
        tipo: etiquetas.map(tipoCanonico).find(Boolean) ?? null,
        titulo: textoPlano(tarjeta.querySelector(TARJETA.titulo)?.innerHTML),
        ...leerPrecio(textoPlano(tarjeta.querySelector(TARJETA.precio)?.innerHTML)),
        ...lugar(textoPlano(tarjeta.querySelector(TARJETA.lugar)?.innerHTML)),
        ...numeros(datos),
        aptoCredito: plegadas.some((texto) => texto === "apto credito") ? "Sí" : null,
        reservada: disponibilidad(plegadas),
        inmobiliaria,
      } satisfies Aviso;
    });
}

function operacionDe(etiquetas: string[]): Aviso["operacion"] {
  if (etiquetas.some((texto) => /^venta/.test(texto))) return "venta";
  return etiquetas.some((texto) => /^alquiler/.test(texto)) ? "alquiler" : "otra";
}

function disponibilidad(etiquetas: string[]): string | null {
  if (etiquetas.some((texto) => /^vendid/.test(texto))) return "Vendida";
  return etiquetas.some((texto) => /^reservad/.test(texto)) ? "Reservada" : null;
}

function lugar(texto: string | null) {
  const { direccion, zona } = separarZona(texto);
  return { direccion, zona, partido: partidoDe(zona) };
}

function numeros(datos: string[]) {
  const buscar = (patron: RegExp) => cantidad(datos.find((texto) => patron.test(texto)) ?? null);
  const metros = (patron: RegExp) =>
    metrosRazonables(datos.map((texto) => patron.exec(texto)?.[1]).find(Boolean) ?? null);
  const cubiertos = metros(/cubierta\s*([\d.,]+)/);
  const terreno = metros(/(?:total|terreno)\s*([\d.,]+)/);
  return {
    ambientes: buscar(/^\+?\d+ ambiente/),
    dormitorios: buscar(/^\+?\d+ dormitorio(?!s? en suite)/),
    banos: buscar(/^\d+ ba(n|ñ)o/),
    cochera: buscar(/^\d+ cochera/)?.toString() ?? null,
    m2Cubiertos: cubiertos,
    m2Terreno: terreno,
    m2Libres: metrosLibres(terreno, cubiertos),
  };
}

export function leerFichaBuscadorProp(html: string, url: string, inmobiliaria: string): Aviso {
  const clave = claveBuscadorProp(url);
  const documento = parse(html);
  const item = datosEstructurados(html);
  if (!clave || !item) throw new CambioDeFormato(`La ficha no tiene la forma esperada: ${url}`);

  const datos = documento
    .querySelectorAll(FICHA.datos)
    .map((nodo) => textoPlano(nodo.innerHTML)?.replace(/\s+/g, " ") ?? "")
    .filter(Boolean);
  const plegados = datos.map((texto) => foldText(texto).replace(/ m ?2$/, ""));
  const tipo = datos.map(tipoCanonico).find(Boolean) ?? null;
  const operacion = documento.querySelectorAll(FICHA.operacion).map((nodo) => foldText(nodo.text));
  const precio = textoPlano(documento.querySelector(FICHA.precio)?.innerHTML);
  const anios = plegados.map((texto) => /antiguedad\D*(\d+)|(\d+) anos/.exec(texto)).find(Boolean);
  return {
    ...AVISO_VACIO,
    clave,
    idEnFuente: clave.split(":")[1],
    url,
    operacion: operacionDe(operacion),
    tipo,
    titulo: textoPlano(item.nombre),
    ...leerPrecio(precio),
    ...lugar(textoPlano(item.direccion)),
    ...numeros(plegados),
    antiguedad: anios ? Number(anios[1] ?? anios[2]) : null,
    estado: plegados.map((texto, i) => /^estado\b/.test(texto) && datos[i].replace(/^estado:?\s*/i, "")).find(Boolean) || null,
    aptoCredito: plegados.some((texto) => /^(con )?apto credito/.test(texto))
      ? "Sí"
      : plegados.some((texto) => /^(sin|no) apto credito/.test(texto)) ? "No" : null,
    descripcion: textoPlano(documento.querySelector(FICHA.descripcion)?.innerHTML)?.replace(/^acerca de la propiedad\s*/i, "") || null,
    detalles: datos.join(", ") || null,
    ...coordenadas(item.lat, item.lng),
    inmobiliaria,
    ficha: true,
  };
}

/**
 * Dirección y coordenadas de los datos estructurados. Se buscan campo por campo porque
 * varios sitios publican el JSON roto, con saltos de línea dentro de los textos.
 */
function datosEstructurados(html: string) {
  const desde = html.indexOf('"BreadcrumbList"');
  if (desde < 0) return null;
  const bloque = html.slice(desde, html.indexOf("</script>", desde));
  const direccion = campo(bloque, "streetAddress");
  if (direccion === null) return null;
  const inmueble = bloque.slice(0, bloque.indexOf('"streetAddress"'));
  return {
    direccion,
    nombre: campo(inmueble.slice(inmueble.lastIndexOf('"name"')), "name"),
    lat: campo(bloque, "latitude"),
    lng: campo(bloque, "longitude"),
  };
}

function campo(bloque: string, nombre: string): string | null {
  const valor = new RegExp(`"${nombre}"\\s*:\\s*"((?:[^"\\\\]|\\\\[\\s\\S])*)"`).exec(bloque)?.[1];
  if (!valor) return null;
  return valor.replace(/\\u([\da-f]{4})/gi, (_, codigo: string) => String.fromCharCode(parseInt(codigo, 16))).replace(/\\(.)/g, "$1");
}
