import { parseAddress } from "./address.js";
import { mercadoDe, PRINCIPAL, type Limites } from "./mercados.js";

export type LatLng = { lat: number; lng: number };

/**
 * Qué tan bien se conoce el punto. `aviso_aprox` es un punto publicado por la
 * fuente cuya dirección no identifica una puerta ("al 1800", "Pico 3400").
 */
export type Ubicacion =
  | "aviso"
  | "aviso_aprox"
  | "direccion_exacta"
  | "cuadra"
  | "zona"
  | "desconocida";

export const UBICACIONES: Ubicacion[] = [
  "aviso",
  "aviso_aprox",
  "direccion_exacta",
  "cuadra",
  "zona",
  "desconocida",
];

export function esExacta(ubicacion: Ubicacion): boolean {
  return ubicacion === "aviso" || ubicacion === "direccion_exacta";
}

/** Radio en metros del círculo donde puede estar la casa. Cero si el punto es exacto. */
export function radioMetros(ubicacion: Ubicacion): number {
  if (ubicacion === "cuadra" || ubicacion === "aviso_aprox") return 120;
  if (ubicacion === "zona") return 900;
  return 0;
}

export function dentroDe({ south, west, north, east }: Limites, { lat, lng }: LatLng): boolean {
  return lat >= south && lat <= north && lng >= west && lng <= east;
}

export function distanciaKm(a: LatLng, b: LatLng): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

export type LocationRow = {
  partido: string | null;
  direccion_publicada: string | null;
  lat: number | null;
  lng: number | null;
  precision_mapa: string | null;
  geo_lat: number | null;
  geo_lng: number | null;
  geo_precision: string | null;
};

/** El punto publicado, solo si existe y cae en el partido de la casa. */
export function puntoPlanilla(row: Pick<LocationRow, "lat" | "lng" | "partido">): LatLng | null {
  if (row.lat === null || row.lng === null) return null;
  const point = { lat: row.lat, lng: row.lng };
  return dentroDe((mercadoDe(row.partido) ?? PRINCIPAL).limites, point) ? point : null;
}

export function resolveLocation(row: LocationRow): {
  point: LatLng | null;
  ubicacion: Ubicacion;
} {
  const planilla = puntoPlanilla(row);
  if (planilla) {
    const precision = (row.precision_mapa ?? "desconocida") as Ubicacion;
    if (precision !== "aviso") return { point: planilla, ubicacion: precision };
    const parsed = parseAddress(row.direccion_publicada);
    const aproximada = parsed === null || parsed.aproximada;
    return { point: planilla, ubicacion: aproximada ? "aviso_aprox" : "aviso" };
  }
  if (row.geo_lat !== null && row.geo_lng !== null) {
    return {
      point: { lat: row.geo_lat, lng: row.geo_lng },
      ubicacion: (row.geo_precision ?? "desconocida") as Ubicacion,
    };
  }
  return { point: null, ubicacion: "desconocida" };
}

/** Una zona puede existir en dos partidos. */
export function claveDeZona(row: { partido: string | null; zona: string | null }): string | null {
  return row.zona && `${row.partido}|${row.zona}`;
}

/** Mediana de los puntos publicados de cada zona. Sale de los propios datos. */
export function zoneCenters(
  rows: (Pick<LocationRow, "lat" | "lng" | "partido" | "precision_mapa"> & { zona: string | null })[],
): Map<string, LatLng> {
  const byZone = new Map<string, LatLng[]>();
  for (const row of rows) {
    const point = puntoPlanilla(row);
    const zona = claveDeZona(row);
    if (!point || !zona || row.precision_mapa !== "aviso") continue;
    const points = byZone.get(zona);
    if (points) points.push(point);
    else byZone.set(zona, [point]);
  }
  return new Map(
    [...byZone].map(([zona, points]) => [
      zona,
      { lat: median(points.map((p) => p.lat)), lng: median(points.map((p) => p.lng)) },
    ]),
  );
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

/** Más lejos que esto del centro de su zona, el punto o la zona están mal. */
export const MAX_KM_ZONA = 3.5;
