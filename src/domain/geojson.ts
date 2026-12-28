import type { CatalogProperty } from "./catalog.js";
import { esExacta, radioMetros, type LatLng, type Ubicacion } from "./location.js";

export type PropertyFeature = {
  type: "Feature";
  id: number;
  geometry: { type: "Point"; coordinates: [number, number] };
  properties: {
    id: number;
    direccion: string | null;
    zona: string | null;
    precio: number | null;
    resultado: string | null;
    ubicacion: Ubicacion;
    exacta: boolean;
    radio_m: number;
  };
};

export type PropertyCollection = { type: "FeatureCollection"; features: PropertyFeature[] };

export function toGeoJson(properties: CatalogProperty[]): PropertyCollection {
  const features: PropertyFeature[] = [];
  for (const item of properties) {
    if (item.lat === null || item.lng === null) continue;
    features.push({
      type: "Feature",
      id: item.id,
      geometry: { type: "Point", coordinates: [item.lng, item.lat] },
      properties: {
        id: item.id,
        direccion: item.direccion,
        zona: item.zona,
        precio: item.precio,
        resultado: item.resultado,
        ubicacion: item.ubicacion,
        exacta: esExacta(item.ubicacion),
        radio_m: radioMetros(item.ubicacion),
      },
    });
  }
  return { type: "FeatureCollection", features };
}

/** Círculo en metros reales, para dibujar el área donde puede estar la casa. */
export function circlePolygon(center: LatLng, radius: number, steps = 48) {
  const dLat = radius / 111_320;
  const dLng = dLat / Math.cos((center.lat * Math.PI) / 180);
  const ring: [number, number][] = [];
  for (let step = 0; step <= steps; step += 1) {
    const angle = (step / steps) * 2 * Math.PI;
    ring.push([center.lng + dLng * Math.cos(angle), center.lat + dLat * Math.sin(angle)]);
  }
  return {
    type: "Feature" as const,
    properties: {},
    geometry: { type: "Polygon" as const, coordinates: [ring] },
  };
}
