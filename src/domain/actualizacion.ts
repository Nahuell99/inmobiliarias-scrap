export const ETAPAS = {
  portales: "Portales",
  familias: "Inmobiliarias por sistema",
  propias: "Webs propias",
  reintentos: "Reintentos",
} as const;
export type Etapa = keyof typeof ETAPAS;

export type FuenteLeida = {
  id: string;
  nombre: string;
  etapa: Etapa;
  /** `salteada`: no se le pidió nada, por ejemplo porque cortó el acceso hace poco. */
  estado: "completa" | "parcial" | "error" | "salteada";
  motivo: string | null;
  leidos: number;
  nuevos: number;
  segundos: number;
};

/** Lo justo para reconocer una casa en el resumen. */
export type CasaDelResumen = {
  id: number;
  direccion: string | null;
  zona: string | null;
  precio: number | null;
  resultado: string | null;
  /** Está en la shortlist o en favoritas. */
  marcada: boolean;
};
export type CambioDePrecio = CasaDelResumen & { antes: number };

/** Qué cambió con una actualización. Se cuenta por casa, no por aviso. */
export type ResumenActualizacion = {
  inicio: string;
  fin: string;
  interrumpida: boolean;
  /** Los partidos cuyas fuentes se leyeron. */
  mercados: string[];
  fuentes: FuenteLeida[];
  /** `lista` trae las más importantes; `total` cuenta todas. */
  altas: { total: number; prometedoras: number; porPartido: Record<string, number>; lista: CasaDelResumen[] };
  precios: { total: number; bajaron: number; lista: CambioDePrecio[] };
  bajas: { total: number; lista: CasaDelResumen[] };
  volvieron: number;
  cola: { total: number; nuevas: number };
  repetidas: { total: number; nuevas: number };
  /** Null si no se buscaron direcciones. */
  mapa: { ubicadas: number; porZona: number; sinUbicar: number } | null;
};

export type ActualizacionGuardada = {
  id: number;
  inicio: string;
  /** Null si está en curso o se cortó de golpe. */
  resumen: ResumenActualizacion | null;
};

export type ActualizacionesPayload = {
  /** Qué proceso está escribiendo en la base ahora mismo. */
  enCurso: string | null;
  actualizaciones: ActualizacionGuardada[];
};

/** Lo que falló de verdad: una fuente que siempre se lee a medias no es una novedad. */
export function fuentesConProblemas({ fuentes }: ResumenActualizacion): FuenteLeida[] {
  return fuentes.filter(({ estado, motivo }) => estado === "error" || estado === "salteada" || (estado === "parcial" && !/robots\.txt|^Muestra \d+ avisos por/.test(motivo ?? "")));
}
