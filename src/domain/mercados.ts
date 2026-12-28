import { foldText } from "./text.js";

export type Limites = { south: number; west: number; north: number; east: number };

export type Mercado = {
  id: string;
  nombre: string;
  partido: string;
  /** Rectángulo del partido con unas cuadras de margen. Un punto afuera es un error del aviso. */
  limites: Limites;
  /** Zona con el nombre que se muestra → otras formas en que la escriben las webs. */
  zonas: Record<string, string[]>;
  zonaprop: { busqueda: string; zonas: string[] };
};

/** Para sumar una zona alcanza con agregarla acá: la base, los scrapes, el mapa y los filtros salen de esta lista. */
export const MERCADOS: Mercado[] = [
  {
    id: "lanus",
    nombre: "Lanús",
    partido: "Lanús",
    limites: { south: -34.77, west: -58.46, north: -34.655, east: -58.32 },
    zonas: {
      "Lanús Oeste": [],
      "Lanús Este": [],
      "Remedios de Escalada": ["Remedios de Escalada Este", "Remedios de Escalada Oeste"],
      "Valentín Alsina": [],
      "Gerli": [],
      "Monte Chingolo": [],
      "Lanús": [],
    },
    zonaprop: {
      busqueda: "lanus",
      zonas: ["lanus-oeste", "lanus-este", "remedios-de-escalada-lanus", "valentin-alsina", "gerli-lanus", "monte-chingolo"],
    },
  },
  {
    id: "lomas",
    nombre: "Lomas de Zamora",
    partido: "Lomas de Zamora",
    limites: { south: -34.84, west: -58.5, north: -34.69, east: -58.34 },
    zonas: {
      "Banfield": ["Banfield Este", "Banfield Oeste"],
      "Lomas de Zamora": ["Lomas de Zamora Este", "Lomas de Zamora Oeste", "Lomas"],
      "Temperley": ["Temperley Este", "Temperley Oeste"],
      "Llavallol": [],
      "Turdera": [],
      "Villa Fiorito": ["Fiorito"],
      "Ingeniero Budge": ["Budge"],
      "Villa Centenario": [],
      "Villa Albertina": [],
    },
    // Sin zonas propias: si la búsqueda es larga, se parte solo por precio.
    zonaprop: { busqueda: "lomas-de-zamora", zonas: [] },
  },
];

/** El que se abre por defecto y el de la planilla. */
export const PRINCIPAL = MERCADOS[0];

const ZONAS = new Map(
  MERCADOS.flatMap((mercado) =>
    Object.entries(mercado.zonas).flatMap(([nombre, otras]) =>
      [nombre, ...otras].map((forma) => [foldText(forma), { nombre, mercado }] as const),
    ),
  ),
);

/** Un portal se lee por mercado, cada uno con su corrida y sus bajas: el de Lanús es "zonaprop". */
export function idZonaprop(mercado: Mercado): string {
  return mercado === PRINCIPAL ? "zonaprop" : `zonaprop-${mercado.id}`;
}

export function esZonaprop(fuenteId: string | null): boolean {
  return MERCADOS.some((mercado) => idZonaprop(mercado) === fuenteId);
}

export function mercadoPorId(id: string | null | undefined): Mercado | null {
  return MERCADOS.find((mercado) => mercado.id === id) ?? null;
}

export function mercadoDe(partido: string | null | undefined): Mercado | null {
  return MERCADOS.find((mercado) => mercado.partido === partido) ?? null;
}

/** "lanus oeste" → la zona "Lanús Oeste" y su mercado. Null si no es de ninguno. */
export function zonaConocida(texto: string): { nombre: string; mercado: Mercado } | null {
  return ZONAS.get(foldText(texto)) ?? null;
}

/** Las webs escriben "Lomas De Zamora (Partido)", y a veces ponen una localidad donde va el partido. */
export function partidoCanonico(texto: string | null): string | null {
  if (texto === null) return null;
  const limpio = texto.replace(/\s*\(partido\)|^partido de\s+/gi, "").trim();
  return MERCADOS.find((mercado) => foldText(mercado.partido) === foldText(limpio))?.partido
    ?? zonaConocida(limpio)?.mercado.partido
    ?? texto;
}

/** true si la zona es el partido entero: no dice en qué parte está la casa. */
export function esPartidoEntero(zona: string | null, partido: string | null): boolean {
  return zona !== null && zona === partido;
}
