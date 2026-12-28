import type { EstadoCola, ResultadoCola } from "./cola.js";

export const SITUACIONES = {
  al_dia: "Al día",
  parcial: "Parcial",
  por_portal: "Por Zonaprop",
  con_ayuda: "Cargada con ayuda",
  sin_leer: "Lista para leer",
  en_cola: "Necesita revisión",
  sin_acceso: "Sin acceso",
  sin_catalogo: "Sin catálogo",
} as const;
export type Situacion = keyof typeof SITUACIONES;

export type FuenteDelDirectorio = {
  id: string;
  nombre: string;
  partido: string;
  web: string | null;
  instagram: string | null;
  instagramUrl: string | null;
  telefono: string | null;
  familia: string;
  modo: string;
  situacion: Situacion;
  /** Siempre dice por qué está en esa situación. */
  motivo: string;
  ultimaCorrida: string | null;
  observaciones: string | null;
  /** Casas distintas con algún aviso publicado de esta fuente. */
  casas: number;
  avisos: number;
  casasPlanilla: number | null;
};

export type PendienteIA = {
  id: number;
  fuenteId: string | null;
  fuente: string | null;
  casaId: number | null;
  url: string | null;
  motivo: string;
  /** 1 es lo más urgente. */
  prioridad: number;
  estado: EstadoCola;
  /** Lo que se cargó y espera que alguien lo acepte, o lo que ya se aceptó. */
  resultado: ResultadoCola | null;
  quien: string | null;
  actualizada: string | null;
};

export type DirectorioPayload = { fuentes: FuenteDelDirectorio[]; cola: PendienteIA[] };

export const FAMILIAS: Record<string, string> = {
  buscadorprop: "BuscadorProp",
  zonaprop: "Zonaprop",
  xintel: "Xintel",
  tokko: "Tokko",
  argencasas: "Argencasas",
  tecnogestion: "Tecnogestión",
  argenprop: "Argenprop",
  propia: "Web propia",
  red_social: "Red social",
  desconocida: "Sin reconocer",
};
