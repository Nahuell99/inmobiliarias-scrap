import type { Criterios } from "../domain/criteria";
import type { ActualizacionesPayload } from "../domain/actualizacion";
import type { AccionCola, ResultadoCola } from "../domain/cola";
import type { DirectorioPayload } from "../domain/directorio";
import { fold } from "./format";
import type { CatalogDetail, CatalogPayload, CatalogProperty, PropertyPatch } from "./types";

const REINTENTOS = 8;

let version: string | null = null;

/** Si otro proceso, como una actualización, cambió el catálogo desde que se cargó. Cuesta un pedido vacío. */
export async function catalogChanged(): Promise<boolean> {
  const response = await fetch("/api/catalog", { method: "HEAD" }).catch(() => null);
  const actual = response?.ok ? response.headers.get("ETag") : null;
  return actual !== null && version !== null && actual !== version;
}

export async function fetchDetails(ids: number[], signal: AbortSignal): Promise<CatalogDetail[]> {
  const response = await fetch(`/api/properties?ids=${ids.join(",")}`, { signal });
  if (!response.ok) throw new Error("No se pudieron leer los avisos");
  return (await response.json()) as CatalogDetail[];
}

/** Las descripciones ya normalizadas para buscar en ellas. Se piden una vez, al usar el buscador. */
export async function fetchDescriptions(): Promise<Map<number, string>> {
  const response = await fetch("/api/descriptions");
  if (!response.ok) throw new Error("No se pudieron leer las descripciones");
  const filas = (await response.json()) as [number, string][];
  return new Map(filas.map(([id, texto]) => [id, fold(texto)]));
}

/** Con `npm run dev` la web arranca antes que la API: se espera un poco antes de fallar. */
export async function fetchCatalog(): Promise<CatalogPayload> {
  for (let attempt = 1; ; attempt += 1) {
    const response = await fetch("/api/catalog").catch(() => null);
    if (response?.ok) {
      version = response.headers.get("ETag");
      return (await response.json()) as CatalogPayload;
    }
    if (attempt === REINTENTOS) throw new Error("No se pudo leer el catálogo");
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}

export async function patchProperty(id: number, patch: PropertyPatch): Promise<CatalogProperty> {
  const response = await fetch(`/api/properties/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
    // El guardado sigue aunque se cierre la pestaña.
    keepalive: true,
  }).catch(() => null);
  if (!response?.ok) {
    throw new Error("No se pudo guardar el cambio. Fijate que la API local siga corriendo.");
  }
  return (await response.json()) as CatalogProperty;
}

export async function saveCriteria(criterios: Criterios): Promise<void> {
  const response = await fetch("/api/criteria", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(criterios),
  }).catch(() => null);
  if (response?.ok) return;
  const body = (await response?.json().catch(() => null)) as { error?: string } | null;
  throw new Error(body?.error ?? "No se pudo recalcular. Fijate que la API local siga corriendo.");
}

export async function fetchDirectory(): Promise<DirectorioPayload> {
  const response = await fetch("/api/directory").catch(() => null);
  if (!response?.ok) throw new Error("No se pudo leer el directorio. Fijate que la API local siga corriendo.");
  return (await response.json()) as DirectorioPayload;
}

/** Devuelve el catálogo entero: unir dos casas cambia grupos y pares pendientes. */
export async function decidePair(a: number, b: number, decision: "misma" | "distinta" | null): Promise<CatalogPayload> {
  const response = await fetch("/api/duplicates", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ a, b, decision }),
  }).catch(() => null);
  const body = (await response?.json().catch(() => null)) as (CatalogPayload & { error?: string }) | null;
  if (!response?.ok || !body) throw new Error(body?.error ?? "No se pudo guardar. Fijate que la API local siga corriendo.");
  version = response.headers.get("ETag");
  return body;
}

export async function fetchUpdates(): Promise<ActualizacionesPayload> {
  const response = await fetch("/api/updates").catch(() => null);
  if (!response?.ok) throw new Error("No se pudieron leer las actualizaciones. Fijate que la API local siga corriendo.");
  return (await response.json()) as ActualizacionesPayload;
}

export async function moveQueue(id: number, accion: AccionCola, resultado?: ResultadoCola | unknown): Promise<DirectorioPayload> {
  const response = await fetch(`/api/queue/${id}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ accion, resultado }),
  }).catch(() => null);
  const body = (await response?.json().catch(() => null)) as (DirectorioPayload & { error?: string }) | null;
  if (!response?.ok || !body) throw new Error(body?.error ?? "No se pudo guardar. Fijate que la API local siga corriendo.");
  return body;
}
