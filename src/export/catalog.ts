import fs from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";
import { DATA_DIR } from "../db/client.js";
import { loadCriteria } from "../db/criteria.js";
import { paresDudosos, paresResueltos } from "../db/duplicados.js";
import type { CatalogDetail, CatalogPayload, CatalogProperty } from "../domain/catalog.js";
import {
  costoConGastos,
  otrosDatosAVerificar,
  otrosMotivos,
  type Criterios,
} from "../domain/criteria.js";
import { toGeoJson, type PropertyCollection } from "../domain/geojson.js";
import { mercadosActivos } from "../db/mercados.js";
import {
  claveDeZona,
  distanciaKm,
  MAX_KM_ZONA,
  resolveLocation,
  zoneCenters,
  type LatLng,
} from "../domain/location.js";

export const EXPORT_DIR = path.join(DATA_DIR, "export");
export const PROPERTIES_JSON = path.join(EXPORT_DIR, "properties.json");
export const PROPERTIES_GEOJSON = path.join(EXPORT_DIR, "properties.geojson");

type PropertyRow = {
  id: number;
  direccion_publicada: string | null;
  partido: string;
  zona: string | null;
  tipo: string | null;
  precio_referencia: number | null;
  ambientes: number | null;
  dormitorios: number | null;
  banos: number | null;
  cochera: string | null;
  m2_cubiertos: number | null;
  m2_terreno: number | null;
  m2_libres: number | null;
  medidas_lote: string | null;
  apto_credito: string | null;
  estado_aviso: string | null;
  alquilada_reservada: string | null;
  dos_o_mas_viviendas: string | null;
  antiguedad_anios: number | null;
  detalles: string | null;
  inmobiliaria: string | null;
  avisos_unificados: number | null;
  duplicate_group_id: string | null;
  lat: number | null;
  lng: number | null;
  precision_mapa: string | null;
  geo_lat: number | null;
  geo_lng: number | null;
  geo_precision: string | null;
  nivel_revision: string | null;
  resultado_criterios: string | null;
  requisitos_confirmados: number | null;
  entra_en_presupuesto: string | null;
  independiente: string | null;
  habitable: string | null;
  patio: string | null;
  ampliable: string | null;
  patio_aviso: string | null;
  ampliable_aviso: string | null;
  notas: string | null;
  shortlist: number;
  shortlist_orden: number | null;
  candidata: number;
  descartada: number;
  favorita: number;
  por_que: string | null;
  que_preguntar: string | null;
  motivos_no_cumple: string | null;
  datos_a_verificar: string | null;
  zona_preferida: string | null;
  origen_datos: string | null;
  extras_json: string | null;
  origen: string;
};

type ListingRow = {
  id: string;
  property_id: number;
  rol: string;
  url_aviso: string | null;
  url_mapa: string | null;
  url_mapa_direccion: string | null;
  inmobiliaria: string | null;
  fuente: string | null;
  precio: number | null;
  detalles: string | null;
  active: number;
  first_seen_at: string;
  scraped_at: string | null;
};

type PrecioRow = { listing_id: string; precio: number; captured_at: string };

export function loadCatalog(db: Database.Database): CatalogPayload {
  return buildCatalog(db, null);
}

/** Una sola casa, para responder un cambio sin rearmar todo el catálogo. */
export function loadProperty(db: Database.Database, id: number): CatalogProperty | null {
  return buildCatalog(db, id).properties[0] ?? null;
}

function buildCatalog(db: Database.Database, id: number | null): CatalogPayload {
  const { actuales, planilla } = loadCriteria(db);
  const listings = leerAvisos(db, id === null ? null : [id]);
  const precios = leerPrecios(db, id === null ? null : [id]);
  const properties = db
    .prepare("SELECT * FROM properties WHERE @id IS NULL OR id = @id ORDER BY id")
    .all({ id }) as PropertyRow[];
  const centers = zoneCenters(
    db.prepare("SELECT lat, lng, partido, zona, precision_mapa FROM properties").all() as Parameters<
      typeof zoneCenters
    >[0],
  );

  const listingsByProperty = Map.groupBy(listings, (listing) => listing.property_id);

  return {
    criterios: actuales,
    criteriosPlanilla: planilla,
    partidos: mercadosActivos(db).map(({ partido }) => partido),
    properties: properties.map((row) =>
      toCatalogProperty(row, listingsByProperty.get(row.id) ?? [], precios, actuales, centers),
    ),
    dudosas: id === null ? paresDudosos(db) : [],
    resueltos: id === null ? paresResueltos(db) : [],
  };
}

type Precios = Map<string, { precio: number; fecha: string }[]>;

const DE_ESAS = "@ids IS NULL OR property_id IN (SELECT value FROM json_each(@ids))";

function leerAvisos(db: Database.Database, ids: number[] | null): ListingRow[] {
  return db
    .prepare(
      `SELECT l.id, l.property_id, l.rol, l.url_aviso, l.url_mapa, l.url_mapa_direccion,
              l.inmobiliaria, l.precio, l.detalles, l.active, l.first_seen_at, l.scraped_at,
              -- Las inmobiliarias también publican en Zonaprop: la fuente es donde está el aviso.
              CASE WHEN l.url_aviso LIKE '%zonaprop.com.ar/%' THEN 'Zonaprop' ELSE s.nombre END AS fuente
       FROM listings l
       LEFT JOIN sources s ON s.id = l.source_id
       WHERE ${DE_ESAS}
       ORDER BY CASE l.rol WHEN 'principal' THEN 0 ELSE 1 END, l.id`,
    )
    .all({ ids: ids && JSON.stringify(ids) }) as ListingRow[];
}

function leerPrecios(db: Database.Database, ids: number[] | null): Precios {
  const filas = db
    .prepare(
      `SELECT listing_id, precio, captured_at FROM price_history
       WHERE listing_id IN (SELECT id FROM listings WHERE ${DE_ESAS}) ORDER BY captured_at, id`,
    )
    .all({ ids: ids && JSON.stringify(ids) }) as PrecioRow[];
  const precios: Precios = new Map();
  for (const { listing_id, precio, captured_at } of filas) {
    const paso = { precio, fecha: captured_at };
    const pasos = precios.get(listing_id);
    if (pasos) pasos.push(paso);
    else precios.set(listing_id, [paso]);
  }
  return precios;
}

/** Los avisos, el historial y la descripción de unas pocas casas, o de todas para el export. */
export function loadDetails(db: Database.Database, ids: number[] | null): CatalogDetail[] {
  const precios = leerPrecios(db, ids);
  const textos = leerDescripciones(db, ids);
  const avisos = Map.groupBy(leerAvisos(db, ids), (listing) => listing.property_id);
  return [...avisos].map(([id, suyos]) => ({
    id,
    descripcion: textos.get(id) ?? null,
    listings: suyos.map((listing) => ({
      id: listing.id,
      rol: listing.rol,
      urlAviso: listing.url_aviso,
      urlMapa: listing.url_mapa,
      urlMapaDireccion: listing.url_mapa_direccion,
      inmobiliaria: listing.inmobiliaria,
      fuente: listing.fuente,
      precio: listing.precio,
      detalles: listing.detalles,
      publicado: Boolean(listing.active),
      revisadoEl: listing.scraped_at,
      precios: precios.get(listing.id) ?? [],
    })),
  }));
}

/** La primera descripción de cada casa, empezando por su aviso principal. */
export function leerDescripciones(db: Database.Database, ids: number[] | null = null): Map<number, string> {
  const filas = db
    .prepare(
      `SELECT property_id, descripcion FROM listings
       WHERE property_id IS NOT NULL AND descripcion IS NOT NULL AND descripcion <> '' AND (${DE_ESAS})
       ORDER BY CASE rol WHEN 'principal' THEN 1 ELSE 0 END, id DESC`,
    )
    .all({ ids: ids && JSON.stringify(ids) }) as { property_id: number; descripcion: string }[];
  return new Map(filas.map((fila) => [fila.property_id, fila.descripcion]));
}

function toCatalogProperty(
  row: PropertyRow,
  propertyListings: ListingRow[],
  precios: Precios,
  criterios: Criterios,
  centers: Map<string, LatLng>,
): CatalogProperty {
  const { point, ubicacion } = resolveLocation(row);
  const center = centers.get(claveDeZona(row) ?? "");
  // El aviso que fija el precio de la casa: si otro cambió, la casa no subió ni bajó.
  const cambio = propertyListings
    .map((listing) => precios.get(listing.id) ?? [])
    .find((pasos) => pasos.length > 1 && pasos.at(-1)!.precio === row.precio_referencia);
  const precioAnterior = cambio?.at(-2)?.precio ?? null;
  const extras = JSON.parse(row.extras_json ?? "{}") as Record<string, unknown>;
  return {
    id: row.id,
    direccion: row.direccion_publicada,
    partido: row.partido,
    zona: row.zona,
    tipo: row.tipo,
    precio: row.precio_referencia,
    costoConGastos: costoConGastos(row.precio_referencia, criterios),
    ambientes: row.ambientes,
    dormitorios: row.dormitorios,
    banos: row.banos,
    cochera: row.cochera,
    m2Cubiertos: row.m2_cubiertos,
    m2Terreno: row.m2_terreno,
    m2Libres: row.m2_libres,
    medidasLote: row.medidas_lote,
    aptoCredito: row.apto_credito,
    estadoAviso: row.estado_aviso,
    alquiladaReservada: row.alquilada_reservada,
    dosOMasViviendas: row.dos_o_mas_viviendas,
    antiguedadAnios: row.antiguedad_anios,
    detalles: row.detalles,
    inmobiliaria: row.inmobiliaria,
    avisosUnificados: row.avisos_unificados,
    duplicateGroupId: row.duplicate_group_id,
    lat: point?.lat ?? null,
    lng: point?.lng ?? null,
    ubicacion,
    ubicacionDudosa: Boolean(point && center && distanciaKm(point, center) > MAX_KM_ZONA),
    nivelRevision: row.nivel_revision,
    resultado: row.resultado_criterios,
    requisitosConfirmados: row.requisitos_confirmados,
    entraEnPresupuesto: row.entra_en_presupuesto,
    independiente: row.independiente,
    habitable: row.habitable,
    patio: row.patio,
    ampliable: row.ampliable,
    patioSegunAviso: row.patio_aviso,
    ampliableSegunAviso: row.ampliable_aviso,
    notas: row.notas,
    shortlist: Boolean(row.shortlist),
    shortlistOrden: row.shortlist_orden,
    candidata: Boolean(row.candidata),
    descartada: Boolean(row.descartada),
    favorita: Boolean(row.favorita),
    porQue: row.por_que,
    quePreguntar: row.que_preguntar,
    otrosMotivos: otrosMotivos(row.motivos_no_cumple),
    otrosDatosAVerificar: otrosDatosAVerificar(row.datos_a_verificar),
    zonaPreferida: row.zona_preferida,
    origenDatos: row.origen_datos,
    distanciaEstacionM: numberOrNull(extras["Distancia a estación Lanús (m)"]),
    usdPorM2:
      row.precio_referencia !== null && row.m2_cubiertos
        ? row.precio_referencia / row.m2_cubiertos
        : null,
    // La planilla comparó el precio que tenía entonces.
    comparacionPrecio:
      precioAnterior === null
        ? textOrNull(extras["Comparación con precio mediano de la localidad"])
        : null,
    agregadaEl:
      row.origen === "scrape"
        ? propertyListings.map((listing) => listing.first_seen_at).sort()[0] ?? null
        : null,
    precioAnterior,
    publicada: propertyListings.some((listing) => listing.active && listing.scraped_at)
      ? true
      : propertyListings.length > 0 && propertyListings.every((listing) => !listing.active)
        ? false
        : null,
    fuentes: [...new Set(propertyListings.flatMap(({ fuente }) => fuente ?? []))],
    avisos: propertyListings.length,
    urlAviso: propertyListings.find((listing) => listing.url_aviso)?.url_aviso ?? null,
  };
}

function numberOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function textOrNull(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

export function exportCatalog(db: Database.Database): {
  payload: CatalogPayload;
  geojson: PropertyCollection;
} {
  const payload = loadCatalog(db);
  const geojson = toGeoJson(payload.properties);
  fs.mkdirSync(EXPORT_DIR, { recursive: true });
  // El archivo lleva todo: no hay a quién pedirle el detalle.
  const detalles = new Map(loadDetails(db, null).map((detalle) => [detalle.id, detalle]));
  const completas = payload.properties.map((casa) => ({ descripcion: null, listings: [], ...casa, ...detalles.get(casa.id) }));
  fs.writeFileSync(PROPERTIES_JSON, JSON.stringify({ generatedAt: new Date().toISOString(), ...payload, properties: completas }), "utf8");
  fs.writeFileSync(PROPERTIES_GEOJSON, JSON.stringify(geojson), "utf8");
  return { payload, geojson };
}
