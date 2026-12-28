import { parseAddress } from "./address.js";
import { zonaConocida } from "./mercados.js";
import { foldText } from "./text.js";

export { foldText };

export function slugify(value: string): string {
  return foldText(value)
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function asText(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed === "" ? null : trimmed;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }
  if (typeof value === "boolean") return value ? "Sí" : "No";
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).trim() || null;
}

export function asNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  const text = asText(value);
  if (!text) return null;
  const folded = foldText(text);
  if (folded === "consultar" || folded === "no informa" || folded === "s/d") {
    return null;
  }
  const compact = text.replace(/\s/g, "");
  // "89.000" son miles; "144.4" es un decimal con punto.
  const normalized = /^-?\d+\.\d{1,2}$/.test(compact)
    ? compact
    : compact.replace(/\./g, "").replace(",", ".");
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

export function asInteger(value: unknown): number | null {
  const parsed = asNumber(value);
  return parsed === null ? null : Math.round(parsed);
}

export function normalizeZone(value: unknown): string | null {
  const text = asText(value);
  if (!text) return null;
  return zonaConocida(text)?.nombre ?? text;
}

export function normalizeAddress(value: unknown): string | null {
  const text = asText(value);
  if (!text) return null;
  return foldText(text);
}

export function mapPrecision(puntoMapa: unknown, address: unknown): string {
  const punto = foldText(asText(puntoMapa) ?? "");
  if (punto.includes("del aviso")) return "aviso";
  if (punto.includes("por zona")) return "zona";
  if (punto.includes("por direccion")) return addressPrecision(asText(address));
  return "desconocida";
}

/** La precisión máxima que permite el texto publicado, sin importar quién geocodifique. */
export function addressPrecision(address: string | null): "direccion_exacta" | "cuadra" | "zona" {
  const parsed = parseAddress(address);
  if (!parsed || (parsed.altura === null && parsed.cruce === null)) return "zona";
  return parsed.aproximada ? "cuadra" : "direccion_exacta";
}

export function extractMapsCoords(url: string | null): { lat: number; lng: number } | null {
  if (!url) return null;
  const decoded = decodeURIComponent(url);
  const match = decoded.match(/query=(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/i);
  if (!match) return null;
  const lat = Number(match[1]);
  const lng = Number(match[2]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return { lat, lng };
}

export function inferFamily(web: string | null, observaciones: string | null): string {
  const haystack = foldText(`${web ?? ""} ${observaciones ?? ""}`);
  if (haystack.includes("zonaprop")) return "zonaprop";
  if (haystack.includes("argenprop")) return "argenprop";
  if (haystack.includes("argencasas")) return "argencasas";
  if (haystack.includes("staticbp") || haystack.includes("buscadorprop")) return "buscadorprop";
  if (haystack.includes("xintel")) return "xintel";
  if (haystack.includes("facebook") || haystack.includes("instagram")) return "red_social";
  if (web) return "propia";
  return "desconocida";
}

export function inferMode(estado: string | null, web: string | null, family: string): string {
  const status = foldText(estado ?? "");
  if (status.includes("sin catalogo") || family === "red_social") return "ia";
  if (status.includes("sin acceso") || status.includes("parcial")) return "hibrido";
  if (web) return "codigo";
  return "manual";
}

export function normalizeEstadoFuente(estado: unknown): string {
  const text = foldText(asText(estado) ?? "");
  if (text.includes("parcial")) return "parcial";
  if (text.includes("sin acceso")) return "sin_acceso";
  if (text.includes("sin catalogo")) return "sin_catalogo";
  if (text.includes("completa")) return "completa";
  return "pendiente";
}
