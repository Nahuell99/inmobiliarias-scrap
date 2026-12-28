import fs from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";
import { DATA_DIR } from "../db/client.js";
import { mentionsOtherTown, parseAddress } from "../domain/address.js";
import { mercadoDe, PRINCIPAL } from "../domain/mercados.js";
import {
  claveDeZona,
  distanciaKm,
  MAX_KM_ZONA,
  puntoPlanilla,
  zoneCenters,
  type LatLng,
} from "../domain/location.js";
import { addressPrecision } from "../domain/normalize.js";
import { foldText } from "../domain/text.js";
import {
  fetchJson as defaultFetchJson,
  georef,
  nominatim,
  ProviderError,
  type Candidate,
  type FetchJson,
} from "./providers.js";

export const GEOCODE_CACHE_JSON = path.join(DATA_DIR, "geocode-cache.json");

type Row = {
  id: number;
  direccion_publicada: string | null;
  partido: string | null;
  zona: string | null;
  lat: number | null;
  lng: number | null;
  precision_mapa: string | null;
};

type CacheRow = {
  query_normalizada: string;
  lat: number | null;
  lng: number | null;
  precision: string | null;
  proveedor: string | null;
  captured_at: string;
  detalle: string | null;
};

export type GeocodeSummary = {
  pendientes: number;
  desdeCache: number;
  consultadas: number;
  pedidos: number;
  encontradas: number;
  porZona: number;
  sinUbicar: number;
  errores: string[];
  cortada: boolean;
};

export type GeocodeOptions = {
  fetchJson?: FetchJson;
  sleep?: (ms: number) => Promise<void>;
  log?: (line: string) => void;
  /** Vuelve a consultar las direcciones que antes no se encontraron. */
  reintentar?: boolean;
  /** Archivo donde se respalda el caché. `null` lo desactiva. */
  cacheFile?: string | null;
};

const PROVIDERS = [nominatim, georef];
const MAX_ERRORES_SEGUIDOS = 3;
const MISMO_LUGAR_KM = 0.15;

export async function geocodeMissing(
  db: Database.Database,
  options: GeocodeOptions = {},
): Promise<GeocodeSummary> {
  const get = options.fetchJson ?? defaultFetchJson;
  const sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const log = options.log ?? (() => {});
  const cacheFile = options.cacheFile === undefined ? GEOCODE_CACHE_JSON : options.cacheFile;
  if (cacheFile) loadCacheFile(db, cacheFile);

  const rows = db
    .prepare("SELECT id, direccion_publicada, partido, zona, lat, lng, precision_mapa FROM properties")
    .all() as Row[];
  const centers = zoneCenters(rows);
  const pending = rows.filter((row) => puntoPlanilla(row) === null);

  const readCache = db.prepare("SELECT * FROM geocode_cache WHERE query_normalizada = ?");
  const writeCache = db.prepare(`
    INSERT INTO geocode_cache (query_normalizada, lat, lng, precision, proveedor, captured_at, detalle)
    VALUES (@query_normalizada, @lat, @lng, @precision, @proveedor, @captured_at, @detalle)
    ON CONFLICT(query_normalizada) DO UPDATE SET
      lat = excluded.lat, lng = excluded.lng, precision = excluded.precision,
      proveedor = excluded.proveedor, captured_at = excluded.captured_at, detalle = excluded.detalle
  `);
  const savePoint = db.prepare(`
    UPDATE properties
    SET geo_lat = ?, geo_lng = ?, geo_precision = ?, geo_proveedor = ? WHERE id = ?
  `);

  const summary: GeocodeSummary = {
    pendientes: pending.length,
    desdeCache: 0,
    consultadas: 0,
    pedidos: 0,
    encontradas: 0,
    porZona: 0,
    sinUbicar: 0,
    errores: [],
    cortada: false,
  };
  const fresh = new Set<string>();
  let failures = 0;

  for (const row of pending) {
    const center = centers.get(claveDeZona(row) ?? "");
    const key = cacheKey(row);
    let hit: CacheRow | undefined;

    if (key) {
      hit = readCache.get(key) as CacheRow | undefined;
      const retry = options.reintentar && hit?.lat === null && !fresh.has(key);
      if (hit && !retry) {
        summary.desdeCache += 1;
      } else if (!summary.cortada) {
        try {
          hit = await lookup(row, key, center);
          writeCache.run(hit);
          fresh.add(key);
          failures = 0;
          summary.consultadas += 1;
          log(`${row.direccion_publicada} (${row.zona}): ${hit.proveedor ?? "sin resultado"}`);
        } catch (cause) {
          // Un error de red no es "no existe": no va al caché y se reintenta otro día.
          if (!(cause instanceof ProviderError)) throw cause;
          failures += 1;
          summary.errores.push(cause.message);
          summary.cortada = cause.bloqueo || failures >= MAX_ERRORES_SEGUIDOS;
        }
      }
    }

    if (hit && hit.lat !== null && hit.lng !== null) {
      savePoint.run(hit.lat, hit.lng, hit.precision, hit.proveedor, row.id);
      summary.encontradas += 1;
    } else if (center && !mentionsOtherTown(row.direccion_publicada, row.partido)) {
      savePoint.run(center.lat, center.lng, "zona", "centro_zona", row.id);
      summary.porZona += 1;
    } else {
      savePoint.run(null, null, null, null, row.id);
      summary.sinUbicar += 1;
    }
  }

  if (cacheFile) saveCacheFile(db, cacheFile);
  return summary;

  async function lookup(row: Row, key: string, center: LatLng | undefined): Promise<CacheRow> {
    const address = parseAddress(row.direccion_publicada)!;
    for (const provider of PROVIDERS) {
      const candidates = await provider.buscar(address, mercadoDe(row.partido) ?? PRINCIPAL, async (url) => {
        await sleep(provider.pausaMs);
        summary.pedidos += 1;
        return get(url);
      });
      const best = pick(candidates, center);
      if (best) {
        return {
          query_normalizada: key,
          lat: best.lat,
          lng: best.lng,
          precision: addressPrecision(row.direccion_publicada),
          proveedor: provider.id,
          captured_at: new Date().toISOString(),
          detalle: best.detalle,
        };
      }
    }
    return {
      query_normalizada: key,
      lat: null,
      lng: null,
      precision: null,
      proveedor: null,
      captured_at: new Date().toISOString(),
      detalle: null,
    };
  }
}

/** La misma calle y altura puede existir en dos localidades: la zona es parte de la clave. */
function cacheKey(row: Row): string | null {
  if (addressPrecision(row.direccion_publicada) === "zona") return null;
  if (mentionsOtherTown(row.direccion_publicada, row.partido)) return null;
  const lugar = row.zona ?? (row.partido === PRINCIPAL.partido ? null : row.partido);
  return `${foldText(row.direccion_publicada ?? "")}|${foldText(lugar ?? "")}`;
}

/**
 * El candidato de la zona publicada, si hay uno solo. Cuando la misma calle y altura
 * aparece en dos lugares creíbles no se adivina: la casa queda ubicada por zona.
 */
function pick(candidates: Candidate[], center: LatLng | undefined): Candidate | null {
  const plausible = candidates.filter(
    (point) => !center || distanciaKm(point, center) <= MAX_KM_ZONA,
  );
  const [first, ...rest] = plausible;
  if (!first || rest.some((point) => distanciaKm(point, first) > MISMO_LUGAR_KM)) return null;
  return first;
}

function loadCacheFile(db: Database.Database, file: string): void {
  if (!fs.existsSync(file)) return;
  const rows = JSON.parse(fs.readFileSync(file, "utf8")) as CacheRow[];
  const insert = db.prepare(`
    INSERT OR IGNORE INTO geocode_cache
      (query_normalizada, lat, lng, precision, proveedor, captured_at, detalle)
    VALUES (@query_normalizada, @lat, @lng, @precision, @proveedor, @captured_at, @detalle)
  `);
  db.transaction(() => rows.forEach((row) => insert.run(row)))();
}

function saveCacheFile(db: Database.Database, file: string): void {
  const rows = db.prepare("SELECT * FROM geocode_cache ORDER BY query_normalizada").all();
  fs.writeFileSync(file, `${JSON.stringify(rows, null, 2)}\n`, "utf8");
}
