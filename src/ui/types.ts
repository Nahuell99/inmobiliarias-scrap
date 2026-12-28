import type { Ubicacion } from "../domain/location";

export type { CatalogDetail, CatalogPayload, CatalogProperty, PropertyPatch } from "../domain/catalog";

/** Null vuelve atrás una decisión. */
export type Decidir = (a: number, b: number, decision: "misma" | "distinta" | null) => Promise<void>;

export type SortKey =
  | "shortlist"
  | "precio"
  | "m2Cubiertos"
  | "m2Terreno"
  | "m2Libres"
  | "direccion"
  | "ubicacion"
  | "resultado";

export type Filters = {
  q: string;
  /** Vacío: todos los partidos. */
  partido: string;
  zona: string;
  resultado: string;
  precioMin: string;
  precioMax: string;
  costoMax: string;
  independiente: string;
  habitable: string;
  patio: string;
  ampliable: string;
  aptoCredito: string;
  m2CubiertosMin: string;
  m2TerrenoMin: string;
  m2LibresMin: string;
  ambientesMin: string;
  dormitoriosMin: string;
  banosMin: string;
  cochera: string;
  inmobiliaria: string;
  fuente: string;
  novedad: string;
  nivelRevision: string;
  ubicacion: Ubicacion | "";
  /** Claves de las características que la casa tiene que tener, separadas por comas. */
  rasgos: string;
  soloShortlist: boolean;
  soloFavoritas: boolean;
  ocultarDescartadas: boolean;
  soloVariosAvisos: boolean;
  ocultarDuplicados: boolean;
  soloDisponibles: boolean;
  sort: SortKey;
  dir: "asc" | "desc";
};
