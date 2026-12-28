import { parse } from "node-html-parser";
import { MERCADOS, mercadoPorId, PRINCIPAL } from "../../domain/mercados.js";
import { normalizeZone, slugify } from "../../domain/normalize.js";
import { foldText } from "../../domain/text.js";
import type { Cliente } from "../cliente.js";
import {
  cantidad, coordenadas, leerPrecio, metrosLibres, metrosRazonables, textoPlano, tipoCanonico, ubicacion,
} from "../normalizar.js";
import { AVISO_VACIO, CambioDeFormato, type Adaptador, type Aviso, type Cobertura, type Fuente, type Tanda } from "../tipos.js";

const MAX_FICHAS = 200;
const PARTIDOS = MERCADOS.map(({ partido }) => `-${slugify(partido)}-gba-`);

/**
 * Tecnogestión: cada búsqueda muestra 10 avisos y el resto se carga al bajar. Se busca por
 * zona y se siguen las "propiedades similares" de cada ficha, que enlazan el resto del catálogo.
 */
export const tecnogestion: Adaptador = {
  id: "tecnogestion",
  nombre: "Tecnogestión",
  pausaMs: 2500,
  fichas: "faltantes",
  tiposRecorridos: null,
  revisaConocidos: true,
  detectar: ({ html }) => (/cdn\.tecnogestion\.com\.ar/i.test(html) && /\/busqueda\/todo\/venta\//.test(html) ? 1 : 0),
  clave: claveTecnogestion,
  listar,
  async ficha(url, fuente, cliente) {
    const pagina = await cliente.get(url);
    return { aviso: leerFichaTecnogestion(pagina.cuerpo, url, fuente.nombre), ref: pagina.ref };
  },
};

export function claveTecnogestion(url: string): string | null {
  const { hostname, pathname } = new URL(url);
  const id = /^\/inmueble\/.+-lp(\d{4,})\/?$/.exec(pathname)?.[1];
  return id ? `${hostname.replace(/^www\./, "")}:${id}` : null;
}

async function* listar(fuente: Fuente, cliente: Cliente): AsyncGenerator<Tanda, Cobertura> {
  const origen = new URL(fuente.web).origin;
  const { zonas } = mercadoPorId(fuente.market_id) ?? PRINCIPAL;
  const enCola: string[] = [];
  const vistos = new Set<string>();
  const anotar = (html: string) => {
    for (const url of viviendasEnVenta(html, origen)) {
      const clave = claveTecnogestion(url)!;
      if (vistos.has(clave)) continue;
      vistos.add(clave);
      enCola.push(url);
    }
  };

  const general = await cliente.get(`${origen}/busqueda/todo/venta/`);
  if (!/id="CargarMasListado"/.test(general.cuerpo)) throw new CambioDeFormato("El listado de Tecnogestión no tiene la forma esperada");
  anotar(general.cuerpo);
  for (const ruta of ["casa/venta", "casa-chalet/venta", ...Object.keys(zonas).map((zona) => `casa/venta/${slugify(zona)}`)]) {
    anotar((await cliente.get(`${origen}/busqueda/${ruta}/`)).cuerpo);
  }
  for (let leidas = 0; enCola.length > 0 && leidas < MAX_FICHAS; leidas += 1) {
    const url = enCola.shift()!;
    const { cuerpo, ref } = await cliente.get(url);
    anotar(cuerpo);
    yield { avisos: [leerFichaTecnogestion(cuerpo, url, fuente.nombre)], ref };
  }
  return { completa: false, motivo: "Muestra 10 avisos por búsqueda. El resto se sigue desde las fichas parecidas y los conocidos se revisan uno por uno" };
}

/** El tipo, la operación y el partido están en la dirección: así no se abre lo que no interesa. */
export function viviendasEnVenta(html: string, origen: string): string[] {
  const rutas = html.match(/\/inmueble\/[\w-]+-lp\d{4,}/g) ?? [];
  return [...new Set(rutas)]
    .filter((ruta) => tipoDeRuta(ruta) !== null && PARTIDOS.some((partido) => ruta.includes(partido)))
    .map((ruta) => origen + ruta);
}

function tipoDeRuta(ruta: string): string | null {
  return tipoCanonico(/\/inmueble\/([a-z-]+?)-venta-/.exec(ruta)?.[1].replaceAll("-", " ") ?? null);
}

export function leerFichaTecnogestion(html: string, url: string, inmobiliaria: string): Aviso {
  const clave = claveTecnogestion(url);
  const documento = parse(html);
  const contenido = documento.querySelector(".contenido-inmueble");
  const datos = new Map(
    documento.querySelectorAll(".overviewList li").map((nodo) => {
      const valor = nodo.querySelector("span");
      return [foldText(textoPlano(nodo.innerHTML.replace(valor?.outerHTML ?? "", "")) ?? ""), textoPlano(valor?.innerHTML)];
    }),
  );
  if (!clave || !contenido || !datos.has("operacion")) throw new CambioDeFormato(`La ficha no tiene la forma esperada: ${url}`);
  const adicionales = contenido.querySelectorAll("h5").map((nodo) => textoPlano(nodo.innerHTML) ?? "").filter((texto) => texto && !/^expensas/i.test(texto));
  const cubiertos = metrosRazonables(datos.get("sup. cubierta") ?? null);
  const terreno = metrosRazonables(datos.get("sup. propia") ?? datos.get("sup. terreno") ?? datos.get("sup. total") ?? null);
  const ruta = new URL(url).pathname;
  const partido = MERCADOS.find(({ partido }) => ruta.includes(`-${slugify(partido)}-gba-`))?.partido ?? null;
  const operacion = foldText(datos.get("operacion") ?? "");
  return {
    ...AVISO_VACIO,
    clave,
    idEnFuente: clave.split(":")[1],
    url,
    operacion: operacion === "venta" ? "venta" : operacion.startsWith("alquiler") ? "alquiler" : "otra",
    tipo: tipoCanonico(datos.get("producto") ?? null),
    ...leerPrecio(textoPlano(contenido.querySelector(".price")?.innerHTML)),
    direccion: textoPlano(contenido.querySelector(".direccion")?.innerHTML),
    ...ubicacion(normalizeZone(datos.get("barrio")), partido),
    ambientes: cantidad(datos.get("ambientes") ?? null),
    dormitorios: cantidad(datos.get("dormitorios") ?? null),
    banos: cantidad(datos.get("banos") ?? null),
    cochera: cantidad(datos.get("cocheras") ?? null)?.toString() ?? null,
    m2Cubiertos: cubiertos,
    m2Terreno: terreno,
    m2Libres: metrosRazonables(datos.get("sup. libre") ?? null) ?? metrosLibres(terreno, cubiertos),
    estado: datos.get("estado") ?? null,
    aptoCredito: adicionales.some((texto) => /^apto cr/i.test(texto)) ? "Sí" : null,
    descripcion: textoPlano(contenido.querySelector(".contenido-observaciones")?.innerHTML),
    detalles: adicionales.join(", ") || null,
    ...coordenadas(valorDe(html, "hdnLatitud"), valorDe(html, "hdnLongitud")),
    inmobiliaria,
    ficha: true,
  };
}

function valorDe(html: string, id: string): string | null {
  return new RegExp(`id="${id}" value="(-?[\\d.]+)"`).exec(html)?.[1] ?? null;
}
