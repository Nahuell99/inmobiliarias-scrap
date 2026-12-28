import { z } from "zod";
import { normalizeZone, slugify } from "../../domain/normalize.js";
import { foldText } from "../../domain/text.js";
import {
  cantidad, coordenadas, leerPrecio, metrosLibres, metrosRazonables, textoPlano, tipoCanonico, ubicacion,
} from "../normalizar.js";
import { AVISO_VACIO, CambioDeFormato, type Adaptador, type Aviso } from "../tipos.js";
import { objetoJson } from "./zonaprop.js";

const SITIO = "campisi.com.ar";
const dato = z.union([z.string(), z.number()]).nullish();
const inmueble = z.object({
  id: z.number(), title: z.string(), barrio: z.string().nullish(), price: z.string().nullish(), operacion: z.string(), type: z.string(),
  credito: z.boolean().nullish(), desc: z.string().nullish(), m2_totales: dato, m2_cubiertos: dato, ambientes: dato, dormitorios: dato,
  banos: dato, cocheras: dato, antiguedad: dato, lat: dato, lng: dato,
});

/** Web propia de Campisi: la página de propiedades trae el catálogo entero en `CP_PROPS`. */
export const campisi: Adaptador = {
  id: "campisi",
  nombre: "Campisi",
  familia: "propia",
  pausaMs: 3000,
  fichas: "ninguna",
  tiposRecorridos: null,
  detectar: ({ url }) => (new URL(url).hostname.replace(/^www\./, "") === SITIO ? 1 : 0),
  clave: claveCampisi,
  async *listar(fuente, cliente) {
    const { cuerpo, ref } = await cliente.get(`https://${SITIO}/propiedades/`);
    yield { avisos: leerListadoCampisi(cuerpo, fuente.nombre), ref };
    return { completa: true };
  },
  async ficha(url, fuente, cliente) {
    const { cuerpo, ref } = await cliente.get(`https://${SITIO}/propiedades/`);
    const aviso = leerListadoCampisi(cuerpo, fuente.nombre).find((item) => item.clave === claveCampisi(url));
    if (!aviso) throw new CambioDeFormato(`El catálogo de Campisi ya no trae ${url}`);
    return { aviso, ref };
  },
};

export function claveCampisi(url: string): string | null {
  const { hostname, pathname } = new URL(url);
  if (hostname.replace(/^www\./, "") !== SITIO) return null;
  const nombre = /^\/propiedad\/([\w-]+)\/?$/.exec(pathname)?.[1];
  return nombre ? `${SITIO}:${nombre}` : null;
}

export function leerListadoCampisi(html: string, inmobiliaria: string): Aviso[] {
  const { data } = z.array(inmueble).min(1).safeParse(objetoJson(html, "CP_PROPS ="));
  if (!data) throw new CambioDeFormato("El catálogo de Campisi no tiene la forma esperada");
  // WordPress arma el link con el título, y numera los repetidos por orden de carga.
  const repetidos = new Map<string, number>();
  return data.sort((a, b) => a.id - b.id).map((item) => {
    const nombre = slugify(item.title);
    const vez = (repetidos.get(nombre) ?? 0) + 1;
    repetidos.set(nombre, vez);
    const url = `https://${SITIO}/propiedad/${nombre}${vez > 1 ? `-${vez}` : ""}/`;
    const [direccion, ...resto] = item.title.split(",").map((parte) => parte.trim());
    const lugares = [...(item.barrio ?? "").split(","), ...resto].map((parte) => parte.trim()).filter(Boolean);
    const descripcion = textoPlano(item.desc);
    // Carga departamentos en torre como "casa": lo aclara la primera línea.
    const esDepto = /^(dpto|depto|departamento)\b(?!\.? tipo casa)/.test(foldText(descripcion ?? ""));
    const cubiertos = metrosRazonables(item.m2_cubiertos);
    const terreno = metrosRazonables(item.m2_totales);
    return {
      ...AVISO_VACIO,
      clave: claveCampisi(url)!,
      idEnFuente: String(item.id),
      url,
      operacion: foldText(item.operacion) === "venta" ? "venta" : "alquiler",
      tipo: esDepto ? null : tipoCanonico(item.type),
      titulo: item.title,
      ...leerPrecio(item.price ?? null),
      direccion,
      ...ubicacion(normalizeZone(lugares[0]), lugares.slice(1).find((parte) => ubicacion(null, parte).partido) ?? null),
      ambientes: cantidad(item.ambientes),
      dormitorios: cantidad(item.dormitorios),
      banos: cantidad(item.banos),
      cochera: cantidad(item.cocheras)?.toString() ?? null,
      antiguedad: cantidad(item.antiguedad),
      m2Cubiertos: cubiertos,
      m2Terreno: terreno,
      m2Libres: metrosLibres(terreno, cubiertos),
      aptoCredito: item.credito ? "Sí" : null,
      descripcion,
      ...coordenadas(item.lat, item.lng),
      inmobiliaria,
      ficha: true,
    } satisfies Aviso;
  });
}
