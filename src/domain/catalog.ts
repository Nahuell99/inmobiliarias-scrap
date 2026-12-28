import type { Criterios } from "./criteria.js";
import type { Ubicacion } from "./location.js";

export type CatalogListing = {
  id: string;
  rol: string;
  urlAviso: string | null;
  urlMapa: string | null;
  urlMapaDireccion: string | null;
  inmobiliaria: string | null;
  fuente: string | null;
  precio: number | null;
  detalles: string | null;
  publicado: boolean;
  /** Última vez que un scrape comprobó si seguía publicado. Null si ninguno lo revisó. */
  revisadoEl: string | null;
  precios: { precio: number; fecha: string }[];
};

export type CatalogProperty = {
  id: number;
  direccion: string | null;
  partido: string;
  zona: string | null;
  tipo: string | null;
  precio: number | null;
  costoConGastos: number | null;
  ambientes: number | null;
  dormitorios: number | null;
  banos: number | null;
  cochera: string | null;
  m2Cubiertos: number | null;
  m2Terreno: number | null;
  m2Libres: number | null;
  medidasLote: string | null;
  aptoCredito: string | null;
  estadoAviso: string | null;
  alquiladaReservada: string | null;
  dosOMasViviendas: string | null;
  antiguedadAnios: number | null;
  detalles: string | null;
  inmobiliaria: string | null;
  avisosUnificados: number | null;
  duplicateGroupId: string | null;
  /** Punto a mostrar: el del aviso si sirve; si no, el geocodificado. */
  lat: number | null;
  lng: number | null;
  ubicacion: Ubicacion;
  /** El punto cae lejos del resto de las casas de la zona publicada. */
  ubicacionDudosa: boolean;
  nivelRevision: string | null;
  resultado: string | null;
  requisitosConfirmados: number | null;
  entraEnPresupuesto: string | null;
  independiente: string | null;
  habitable: string | null;
  patio: string | null;
  ampliable: string | null;
  /** Lo que dice el aviso. Null si depende de los metros libres. */
  patioSegunAviso: string | null;
  ampliableSegunAviso: string | null;
  /** Las características propias que se buscaron en el texto, por clave. */
  rasgos: Record<string, string>;
  notas: string | null;
  shortlist: boolean;
  shortlistOrden: number | null;
  candidata: boolean;
  descartada: boolean;
  favorita: boolean;
  porQue: string | null;
  quePreguntar: string | null;
  /** Observaciones de la planilla que el motor no evalúa: zona preferida, vendida. */
  otrosMotivos: string[];
  otrosDatosAVerificar: string[];
  zonaPreferida: string | null;
  origenDatos: string | null;
  distanciaEstacionM: number | null;
  usdPorM2: number | null;
  comparacionPrecio: string | null;
  /** Fecha en que la encontró el scrape. Null si ya estaba en la planilla. */
  agregadaEl: string | null;
  /** Precio anterior del aviso que da el precio de la casa. Null si no cambió. */
  precioAnterior: number | null;
  /** Null si ningún scrape revisó todavía todos sus avisos. */
  publicada: boolean | null;
  /** Dónde está publicada. */
  fuentes: string[];
  avisos: number;
  urlAviso: string | null;
};

/** Lo pesado de cada casa. Se pide al abrir la ficha: era la mitad del catálogo. */
export type CatalogDetail = { id: number; descripcion: string | null; listings: CatalogListing[] };

/** Dos casas que pueden ser la misma. Esperan que alguien las mire. */
export type ParDudoso = { a: number; b: number; puntaje: number; aFavor: string[]; enContra: string[] };

export type CatalogPayload = {
  criterios: Criterios;
  criteriosPlanilla: Criterios;
  /** Los partidos que se siguen. El primero es el que se abre por defecto. */
  partidos: string[];
  properties: CatalogProperty[];
  dudosas: ParDudoso[];
  /** Pares que el usuario ya resolvió, para poder deshacerlos. */
  resueltos: { a: number; b: number; decision: "misma" | "distinta" }[];
};

export type PropertyPatch = {
  notas?: string | null;
  favorita?: boolean;
  descartada?: boolean;
  shortlist?: boolean;
  porQue?: string | null;
  quePreguntar?: string | null;
};
