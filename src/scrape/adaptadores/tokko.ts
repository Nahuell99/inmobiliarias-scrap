import { parse, type HTMLElement } from "node-html-parser";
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
const SECCIONES = ["Casas", "PHs"];
/** Lo que responde el sitio cuando se pide una página después de la última. */
const FIN = "--NoMoreProperties--";

/** Webs armadas con Tokko Broker: todas comparten plantilla, direcciones y paginación. */
export const tokko: Adaptador = {
  id: "tokko",
  nombre: "Tokko",
  pausaMs: 3000,
  fichas: "faltantes",
  tiposRecorridos: ["Casa", "Chalet", "PH", "Dúplex / Tríplex"],
  detectar: ({ html }) =>
    // El portal deja su rastro en muchas webs. Solo estas publican las fichas en /p/ID.
    /static\.tokkobroker\.com/i.test(html) && /href=["'][^"']*\/p\/\d+-|\/tfw\//i.test(html) ? 1 : 0,
  clave: claveTokko,
  listar,
  async ficha(url, fuente, cliente) {
    const pagina = await cliente.get(url);
    return { aviso: leerFichaTokko(pagina.cuerpo, url, fuente.nombre), ref: pagina.ref };
  },
};

export function claveTokko(url: string): string | null {
  const { hostname, pathname } = new URL(url);
  const id = /^\/p\/(\d+)(?:-|\/|$)/.exec(pathname)?.[1];
  return id ? `${hostname.replace(/^www\./, "")}:${id}` : null;
}

async function* listar(fuente: Fuente, cliente: Cliente): AsyncGenerator<Tanda, Cobertura> {
  const { origin } = new URL(fuente.web);
  const vistos = new Set<string>();
  for (const seccion of SECCIONES) {
    const base = `${origin}/${seccion}`;
    let termino = false;
    for (let n = 1; n <= MAX_PAGINAS && !termino; n += 1) {
      const { cuerpo, ref } = await cliente.get(n === 1 ? base : `${base}?o=2,2&p=${n}`);
      const avisos = leerListadoTokko(cuerpo, base, fuente.nombre);
      // Una plantilla nueva también enlaza fichas: que no pase por "no hay avisos".
      const noSeEntiende = /href="[^"]*\/p\/\d+-/.test(cuerpo) || !/resultadosB|NoMoreProperties/i.test(cuerpo);
      if (avisos.length === 0 && n === 1 && noSeEntiende) {
        throw new CambioDeFormato("El listado de Tokko no tiene la forma esperada");
      }
      const nuevos = avisos.filter((aviso) => !vistos.has(aviso.clave));
      for (const aviso of nuevos) vistos.add(aviso.clave);
      if (nuevos.length > 0) yield { avisos: nuevos, ref };
      // La primera página trae esa marca en su código, aunque haya más.
      termino = nuevos.length === 0 || (n > 1 && cuerpo.includes(FIN));
    }
    if (!termino) return { completa: false, motivo: `${seccion}: hay más de ${MAX_PAGINAS} páginas` };
  }
  return { completa: true };
}

export function leerListadoTokko(html: string, base: string, inmobiliaria: string): Aviso[] {
  // Hay tres plantillas en uso: la clásica con `li`, una con `div` y otra donde la tarjeta es el link.
  return parse(html)
    .querySelectorAll("li[prop-id], div[prop-id], a[prop-id]")
    .flatMap((tarjeta) => {
      const href = (tarjeta.tagName === "A" ? tarjeta : tarjeta.querySelector('a[href*="/p/"]'))?.getAttribute("href");
      if (!href) return [];
      const url = new URL(href, base).href;
      const clave = claveTokko(url);
      if (!clave) return [];
      const direccion = textoPlano(tarjeta.querySelector(".prop-desc-dir, .card-address, .prop_dir")?.innerHTML)?.replace(/^.*\|\s*/, "") || null;
      const titulo = textoPlano(tarjeta.querySelector(".prop-desc-tipo-ub")?.innerHTML) ?? tituloDeFoto(tarjeta, direccion);
      const valor = tarjeta.querySelector(".prop-valor-nro, .fp_price p, .prop_op");
      const datos = tarjeta.querySelectorAll(".prop_details li, .prop_dato").map((nodo) => foldText(nodo.text).trim());
      return {
        ...AVISO_VACIO,
        clave,
        idEnFuente: clave.split(":")[1],
        url,
        ...encabezado(titulo),
        titulo,
        ...leerPrecio(textoPlano(valor?.childNodes.filter((nodo) => nodo.nodeType === 3).map(String).join(" "))),
        direccion,
        // El número de la tarjeta puede ser de ambientes o de dormitorios: lo dice el ícono.
        ambientes: dibujado(tarjeta, "ambientes") ?? escrito(datos, "ambientes"),
        dormitorios: dibujado(tarjeta, "dormitorios") ?? escrito(datos, "dormitorios"),
        banos: escrito(datos, "banos"),
        inmobiliaria,
      } satisfies Aviso;
    });
}

/** "Foto Casa en Venta en Lanús Este, Lanús JUNCAL 1183" → sin "Foto" ni la dirección. */
function tituloDeFoto(tarjeta: HTMLElement, direccion: string | null): string | null {
  const texto = textoPlano(tarjeta.querySelector("img[alt]")?.getAttribute("alt"))?.replace(/^Foto\s+/i, "") ?? null;
  return (direccion && texto?.endsWith(direccion) ? texto.slice(0, -direccion.length).trim() : texto) || null;
}

function escrito(datos: string[], nombre: string): number | null {
  return cantidad(datos.find((texto) => texto.startsWith(`${nombre}:`)) ?? null);
}

function dibujado(tarjeta: HTMLElement, icono: string): number | null {
  const caja = tarjeta
    .querySelectorAll(".prop-data, .prop-data2")
    .find((nodo) => nodo.querySelector("img")?.getAttribute("src")?.includes(`/${icono}`));
  return cantidad(caja?.querySelector("div")?.text ?? null);
}

/** "Casa en Venta en Valentin Alsina, Lanús" */
function encabezado(titulo: string | null) {
  const partes = /^(.+?) en (venta|alquiler)\b.*? en (.+)$/i.exec(titulo ?? "");
  const lugar = separarZona(partes?.[3] ?? null);
  // Con partido, la zona es lo que va antes de la coma.
  const zona = lugar.direccion ? separarZona(lugar.direccion).zona : lugar.zona;
  return {
    operacion: operacionDe(partes?.[2] ?? ""),
    tipo: tipoCanonico(partes?.[1] ?? null),
    ...ubicacion(zona, lugar.direccion ? lugar.zona : null),
  };
}

function operacionDe(texto: string): Aviso["operacion"] {
  if (/venta/i.test(texto)) return "venta";
  return /alquiler/i.test(texto) ? "alquiler" : "otra";
}

export function leerFichaTokko(html: string, url: string, inmobiliaria: string): Aviso {
  const clave = claveTokko(url);
  const documento = parse(html);
  if (clave && documento.querySelector(".prop-list-title-value")) return leerFichaPremium(documento, clave, url, inmobiliaria);
  const items = documento.querySelectorAll(".ficha_detalle_item");
  if (!clave || items.length === 0) throw new CambioDeFormato(`La ficha no tiene la forma esperada: ${url}`);

  const resumen = new Map(
    items.map((item) => {
      const [nombre, ...valor] = (textoPlano(item.innerHTML) ?? "").split("\n");
      return [foldText(nombre).trim(), valor.join(" ").trim()];
    }),
  );
  const lista = documento
    .querySelectorAll("#lista_informacion_basica li, #lista_superficies li")
    .map((nodo) => (textoPlano(nodo.innerHTML) ?? "").replace(/\s*:\s*/, ": "));
  const otros = documento
    .querySelectorAll("ul.ficha_ul li")
    .map((nodo) => (textoPlano(nodo.innerHTML) ?? "").replace(/\s*:\s*/, ": "))
    .filter((texto) => texto && !lista.includes(texto));
  const dato = (nombre: string) => {
    const fila = lista.find((texto) => foldText(texto).startsWith(`${nombre}:`));
    return fila?.slice(fila.indexOf(":") + 1).trim() || null;
  };

  const operaciones = documento.querySelectorAll(".operation-val");
  const venta = operaciones.find((nodo) => /op-venta/.test(nodo.getAttribute("class") ?? ""));
  const terreno = metrosRazonables(dato("terreno"));
  const cubiertos = metrosRazonables(dato("cubierta")) ?? construidos(dato("total construido"), dato("descubierta"), terreno);
  const credito = foldText(dato("credito") ?? "");
  const condicion = dato("condicion");
  const punto = /LatLng\(\s*(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)\s*\)/.exec(html);
  const titulo = /<meta[^>]*og:title"[^>]*content="([^"]*)/i.exec(html)?.[1] ?? null;
  return {
    ...AVISO_VACIO,
    clave,
    idEnFuente: clave.split(":")[1],
    url,
    operacion: venta ? "venta" : operaciones.length > 0 ? "alquiler" : operacionDe(titulo ?? ""),
    tipo: tipoCanonico(resumen.get("tipo de propiedad") ?? null),
    titulo: textoPlano(titulo)?.replace(/\s+/g, " ") ?? null,
    ...leerPrecio(textoPlano(venta?.innerHTML)),
    direccion: resumen.get("direccion") || null,
    // La ficha no nombra el partido, y hay zonas repartidas entre dos: queda el de la tarjeta.
    zona: separarZona(resumen.get("ubicacion") ?? null).zona,
    ambientes: cantidad(dato("ambientes")),
    dormitorios: cantidad(dato("dormitorios")),
    banos: cantidad(dato("banos")),
    cochera: cantidad(dato("cocheras"))?.toString() ?? null,
    antiguedad: cantidad(dato("antiguedad")),
    m2Cubiertos: cubiertos,
    m2Terreno: terreno,
    m2Libres: metrosLibres(terreno, cubiertos),
    aptoCredito: /^apto/.test(credito) ? "Sí" : /^no apto/.test(credito) ? "No" : null,
    estado: condicion && !/no especificad/i.test(condicion) ? condicion : null,
    descripcion: textoPlano(textoPlano(documento.querySelector("#prop-desc")?.innerHTML)),
    detalles: [...lista, ...otros].filter((texto) => texto && !/no especificad/i.test(texto)).join(", ") || null,
    ...coordenadas(punto?.[1], punto?.[2]),
    inmobiliaria,
    ficha: true,
  };
}

/** La plantilla nueva separa cada dato en dos listas: el nombre y el valor. */
function leerFichaPremium(documento: HTMLElement, clave: string, url: string, inmobiliaria: string): Aviso {
  const datos = new Map<string, string>();
  for (const caja of documento.querySelectorAll(".prop-list-title-value .row > div")) {
    const [nombre, valor] = caja.querySelectorAll("ul").map((nodo) => textoPlano(nodo.innerHTML));
    if (nombre && valor && !/no especificad/i.test(valor)) datos.set(nombre.replace(/\s*:\s*$/, ""), valor);
  }
  const dato = (buscado: string) => [...datos].find(([nombre]) => foldText(nombre) === buscado)?.[1] ?? null;
  const venta = documento
    .querySelectorAll(".prop-detail-prices p")
    .find((nodo) => /venta/i.test(nodo.querySelector(".prop-detail-op-tag")?.text ?? ""));
  const [direccion, zona] = (textoPlano(documento.querySelector(".single_property_title p")?.innerHTML) ?? "").split("|").map((parte) => parte.trim());
  const terreno = metrosRazonables(dato("terreno"));
  const cubiertos = metrosRazonables(dato("cubierta")) ?? construidos(dato("total construido"), dato("descubierta"), terreno);
  const credito = foldText(dato("credito") ?? "");
  return {
    ...AVISO_VACIO,
    clave,
    idEnFuente: clave.split(":")[1],
    url,
    operacion: venta ? "venta" : "alquiler",
    tipo: tipoCanonico(documento.querySelector(".prop-ref-code")?.text.split("|")[1] ?? null),
    titulo: textoPlano(documento.querySelector(".single_property_title h2")?.innerHTML),
    ...leerPrecio(textoPlano(venta?.querySelector(".price-number")?.innerHTML)),
    direccion: direccion || null,
    zona: separarZona(zona ?? null).zona,
    ambientes: cantidad(dato("ambientes")),
    dormitorios: cantidad(dato("dormitorios")),
    banos: cantidad(dato("banos")),
    cochera: cantidad(dato("cocheras"))?.toString() ?? null,
    antiguedad: cantidad(dato("antiguedad")),
    m2Cubiertos: cubiertos,
    m2Terreno: terreno,
    m2Libres: metrosLibres(terreno, cubiertos),
    aptoCredito: /^apto/.test(credito) ? "Sí" : /^no apto/.test(credito) ? "No" : null,
    estado: dato("condicion"),
    descripcion: textoPlano(documento.querySelector(".full-description")?.innerHTML),
    detalles: [...datos].map((par) => par.join(": ")).join(", ") || null,
    inmobiliaria,
    ficha: true,
  };
}

/** "Total construido" a veces incluye el patio. Vale como cubiertos solo si el patio va aparte. */
function construidos(total: string | null, descubierta: string | null, terreno: number | null): number | null {
  const [metros, patio] = [metrosRazonables(total), metrosRazonables(descubierta)];
  if (metros === null || patio === null || terreno === null) return null;
  return Math.abs(metros + patio - terreno) <= terreno * 0.03 ? metros : null;
}
