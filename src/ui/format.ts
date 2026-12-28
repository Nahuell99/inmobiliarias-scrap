import type { Ubicacion } from "../domain/location";
import { foldText } from "../domain/text";

export { foldText as fold };

export const NO_INFORMA = "No informa";

const numberFormat = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 1 });

export function formatNumber(value: number): string {
  return numberFormat.format(value);
}

export function textOrMissing(value: string | null | undefined): string {
  return value?.trim() || NO_INFORMA;
}

export function numberOrMissing(value: number | null | undefined, suffix = ""): string {
  if (value === null || value === undefined || Number.isNaN(value)) return NO_INFORMA;
  return `${formatNumber(value)}${suffix}`;
}

export function moneyOrMissing(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return NO_INFORMA;
  return `USD ${formatNumber(Math.round(value))}`;
}

const dateFormat = new Intl.DateTimeFormat("es-AR", { day: "2-digit", month: "2-digit", year: "numeric" });

export function formatDate(iso: string): string {
  return dateFormat.format(new Date(iso));
}

export const UBICACION_LABEL: Record<Ubicacion, string> = {
  aviso: "Punto del aviso",
  aviso_aprox: "Punto del aviso, altura aproximada",
  direccion_exacta: "Por dirección",
  cuadra: "Cuadra aproximada",
  zona: "Solo zona",
  desconocida: "Sin ubicar",
};

export const UBICACION_CORTA: Record<Ubicacion, string> = {
  aviso: "Del aviso",
  aviso_aprox: "Aviso, aprox.",
  direccion_exacta: "Por dirección",
  cuadra: "Cuadra aprox.",
  zona: "Solo zona",
  desconocida: "Sin ubicar",
};

/** Color por resultado, compartido por la lista, el mapa y la leyenda. */
export const RESULTADO_COLOR: Record<string, string> = {
  "Cumple según el aviso": "#1b7a4b",
  "Falta verificar": "#d08a00",
  "Sin precio": "#5d6f8a",
  "Fuera de presupuesto": "#7a4fa3",
  "No cumple": "#b4442c",
};
export const COLOR_SIN_RESULTADO = "#5d6f8a";

export function hasGarage(value: string | null): boolean | null {
  if (value === null || value.trim() === "") return null;
  const folded = foldText(value);
  if (folded === "si") return true;
  if (folded === "no") return false;
  const parsed = Number(value.replace(",", "."));
  return Number.isFinite(parsed) ? parsed > 0 : true;
}
