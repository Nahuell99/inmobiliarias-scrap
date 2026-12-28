import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import ExcelJS from "exceljs";
import type Database from "better-sqlite3";
import { SEED_DIR, SEED_XLSX_PATH } from "../db/client.js";
import { recalculate, restoreCriteria, toDatos } from "../db/criteria.js";
import { restaurarCola } from "../db/cola.js";
import { actualizarCola } from "../db/directorio.js";
import { agruparDuplicados, restaurarDecisiones } from "../db/duplicados.js";
import { guardarMercados } from "../db/mercados.js";
import { restoreMarks } from "../db/marks.js";
import { restoreSources } from "../db/sources.js";
import { zonaConocida } from "../domain/mercados.js";
import { consolidar } from "../scrape/guardar.js";
import type { DatosEvaluables } from "../domain/criteria.js";
import {
  asInteger,
  asNumber,
  asText,
  extractMapsCoords,
  inferFamily,
  inferMode,
  normalizeAddress,
  normalizeEstadoFuente,
  normalizeZone,
  slugify,
  mapPrecision,
} from "../domain/normalize.js";
import {
  check,
  criterionSchema,
  listingSchema,
  propertySchema,
  sourceSchema,
} from "../domain/schema.js";
import { cellRaw, cellUrl } from "./hyperlink.js";

type Row = Record<string, unknown> & {
  __urls?: Record<string, string | null>;
  /** Columnas cuya celda es una fórmula: el valor se calculó, no se leyó del aviso. */
  __formulas?: Set<string>;
};

/** Resultados que calculó la planilla. */
export type PlanillaValues = {
  resultado: string | null;
  requisitosConfirmados: number | null;
  entraEnPresupuesto: string | null;
  patio: string | null;
  ampliable: string | null;
  /** Con qué datos los calculó. */
  datos: DatosEvaluables;
};

export type ImportSummary = {
  sourceFile: string;
  propertiesRead: number;
  propertiesInserted: number;
  propertiesUpdated: number;
  urlsMissing: number;
  coordsMissing: number;
  unknownZones: string[];
  sources: number;
  shortlist: number;
  candidates: number;
  extraListings: number;
  criteria: number;
  marksRestored: number;
};

const PROPERTY_EXTRA_SKIP = new Set([
  "ID",
  "Resultado",
  "Requisitos confirmados (de 4)",
  "Precio (USD)",
  "Dirección publicada",
  "Zona",
  "Aviso",
  "Mapa",
  "¿Entra en presupuesto?",
  "¿Independiente, no PH?",
  "¿Habitable?",
  "¿Patio?",
  "¿Se puede ampliar?",
  "Metros cubiertos",
  "Terreno o metros totales",
  "Metros libres",
  "Medidas del lote",
  "Ambientes",
  "Dormitorios",
  "Baños",
  "Cochera",
  "Apto crédito",
  "Dos o más viviendas",
  "Antigüedad (años)",
  "Estado según el aviso",
  "Alquilada o reservada",
  "Detalles del aviso",
  "Inmobiliaria",
  "Avisos unificados",
  "Punto del mapa",
  "Nivel de revisión",
  "Mis notas",
  "Latitud",
  "Longitud",
  "Tipo de propiedad",
  "Evaluación según tus preferencias",
  "Motivos por los que no cumple",
  "Datos a verificar",
  "Mi interés",
  "¿En zona preferida?",
  "Google Maps por dirección",
  "Descripción completa",
  "Código del aviso",
  "Origen de los datos",
]);

export async function importSeed(db: Database.Database): Promise<ImportSummary> {
  if (!fs.existsSync(SEED_XLSX_PATH)) {
    throw new Error(`No está la semilla: ${SEED_XLSX_PATH}`);
  }

  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(SEED_XLSX_PATH);

  const casas = readTable(workbook, "Casas", 1);
  const inmobiliarias = readTable(workbook, "Inmobiliarias", 1);
  const criterios = readLoose(workbook, "Criterios");
  const shortlistRows = readTable(workbook, "Para ver primero", 4);
  const candidateRows = readTable(workbook, "Candidatas", 4);
  const extraRows = readTable(workbook, "Otros avisos", 1);
  const resumen = readLoose(workbook, "Resumen");
  const plan = readLoose(workbook, "Plan de compra");

  writeSeedCsv("casas.csv", casas);
  writeSeedCsv("inmobiliarias.csv", inmobiliarias);
  writeSeedCsv("para-ver-primero.csv", shortlistRows);
  writeSeedCsv("candidatas.csv", candidateRows);
  writeSeedCsv("otros-avisos.csv", extraRows);
  writeCriteriaCsv(criterios);

  const now = new Date().toISOString();
  const summary: ImportSummary = {
    sourceFile: SEED_XLSX_PATH,
    propertiesRead: 0,
    propertiesInserted: 0,
    propertiesUpdated: 0,
    urlsMissing: 0,
    coordsMissing: 0,
    unknownZones: [],
    sources: 0,
    shortlist: 0,
    candidates: 0,
    extraListings: 0,
    criteria: 0,
    marksRestored: 0,
  };

  const unknownZones = new Set<string>();

  const run = db.transaction(() => {
    guardarMercados(db);

    const upsertSource = db.prepare(`
      INSERT INTO sources (
        id, nombre, market_id, web, web_texto, instagram, instagram_url,
        telefono, direccion, familia, modo, estado, observaciones,
        casas_anuncia, cargadas_planilla, extras_json
      ) VALUES (
        @id, @nombre, 'lanus', @web, @web_texto, @instagram, @instagram_url,
        @telefono, @direccion, @familia, @modo, @estado, @observaciones,
        @casas_anuncia, @cargadas_planilla, @extras_json
      )
      ON CONFLICT(id) DO UPDATE SET
        nombre = excluded.nombre,
        web = excluded.web,
        web_texto = excluded.web_texto,
        instagram = excluded.instagram,
        instagram_url = excluded.instagram_url,
        telefono = excluded.telefono,
        direccion = excluded.direccion,
        -- El diagnóstico miró la web de verdad: vale más que deducirlo de la planilla.
        familia = CASE WHEN sources.diagnosticada_at IS NULL THEN excluded.familia ELSE sources.familia END,
        modo = CASE WHEN sources.diagnosticada_at IS NULL THEN excluded.modo ELSE sources.modo END,
        estado = CASE WHEN sources.ultima_corrida IS NULL THEN excluded.estado ELSE sources.estado END,
        observaciones = excluded.observaciones,
        casas_anuncia = excluded.casas_anuncia,
        cargadas_planilla = excluded.cargadas_planilla,
        extras_json = excluded.extras_json
    `);

    const sourceByName = new Map<string, string>();
    for (const row of inmobiliarias) {
      const nombre = asText(row["Inmobiliaria"]);
      if (!nombre || slugify(nombre) === "total") continue;
      const webTexto = asText(row["Web o listado"]);
      const web = row.__urls?.["Web o listado"] ?? null;
      const instagram = asText(row["Instagram o red social"]);
      const instagramUrl = row.__urls?.["Instagram o red social"] ?? null;
      const observaciones = asText(row["Observaciones"]);
      const familia = inferFamily(web ?? webTexto, observaciones);
      const estado = normalizeEstadoFuente(row["Estado"]);
      const id = slugify(nombre);
      const source = {
        id,
        nombre,
        web,
        web_texto: webTexto,
        instagram,
        instagram_url: instagramUrl,
        telefono: asText(row["Teléfono o dirección"]),
        direccion: looksLikeAddress(row["Teléfono o dirección"])
          ? asText(row["Teléfono o dirección"])
          : null,
        familia,
        modo: inferMode(asText(row["Estado"]), web ?? webTexto, familia),
        estado,
        observaciones,
        casas_anuncia: asInteger(row["Casas que anuncia"]),
        cargadas_planilla: asInteger(row["Cargadas en la planilla"]),
        extras_json: JSON.stringify(rowWithoutUrls(row)),
      };
      upsertSource.run(check(sourceSchema, source, `la inmobiliaria "${nombre}"`));
      sourceByName.set(slugify(nombre), id);
      summary.sources += 1;
    }

    const existingIds = new Set(
      (db.prepare("SELECT id FROM properties").all() as { id: number }[]).map((row) => row.id),
    );

    const insertProperty = db.prepare(`
      INSERT INTO properties (
        id, market_id, direccion_publicada, direccion_normalizada, zona, partido,
        tipo, precio_referencia, moneda, ambientes, dormitorios, banos, cochera,
        m2_cubiertos, m2_terreno, m2_libres, medidas_lote, apto_credito, estado_aviso,
        alquilada_reservada, dos_o_mas_viviendas, antiguedad_anios, detalles,
        inmobiliaria, avisos_unificados, lat, lng, precision_mapa, punto_mapa,
        nivel_revision, resultado_criterios, requisitos_confirmados, entra_en_presupuesto,
        independiente, habitable, patio, ampliable, patio_aviso, ampliable_aviso,
        planilla_json, notas, evaluacion_preferencias, motivos_no_cumple, datos_a_verificar,
        mi_interes, zona_preferida, extras_json, origen_datos, imported_at, updated_at
      ) VALUES (
        @id, 'lanus', @direccion_publicada, @direccion_normalizada, @zona, 'Lanús',
        @tipo, @precio_referencia, 'USD', @ambientes, @dormitorios, @banos, @cochera,
        @m2_cubiertos, @m2_terreno, @m2_libres, @medidas_lote, @apto_credito, @estado_aviso,
        @alquilada_reservada, @dos_o_mas_viviendas, @antiguedad_anios, @detalles,
        @inmobiliaria, @avisos_unificados, @lat, @lng, @precision_mapa, @punto_mapa,
        @nivel_revision, @resultado_criterios, @requisitos_confirmados, @entra_en_presupuesto,
        @independiente, @habitable, @patio, @ampliable, @patio_aviso, @ampliable_aviso,
        @planilla_json, @notas, @evaluacion_preferencias, @motivos_no_cumple, @datos_a_verificar,
        @mi_interes, @zona_preferida, @extras_json, @origen_datos, @imported_at, @updated_at
      )
      ON CONFLICT(id) DO UPDATE SET
        direccion_publicada = excluded.direccion_publicada,
        direccion_normalizada = excluded.direccion_normalizada,
        zona = excluded.zona,
        tipo = excluded.tipo,
        precio_referencia = excluded.precio_referencia,
        ambientes = excluded.ambientes,
        dormitorios = excluded.dormitorios,
        banos = excluded.banos,
        cochera = excluded.cochera,
        m2_cubiertos = excluded.m2_cubiertos,
        m2_terreno = excluded.m2_terreno,
        m2_libres = excluded.m2_libres,
        medidas_lote = excluded.medidas_lote,
        apto_credito = excluded.apto_credito,
        estado_aviso = excluded.estado_aviso,
        alquilada_reservada = excluded.alquilada_reservada,
        dos_o_mas_viviendas = excluded.dos_o_mas_viviendas,
        antiguedad_anios = excluded.antiguedad_anios,
        detalles = excluded.detalles,
        inmobiliaria = excluded.inmobiliaria,
        avisos_unificados = excluded.avisos_unificados,
        lat = excluded.lat,
        lng = excluded.lng,
        precision_mapa = excluded.precision_mapa,
        punto_mapa = excluded.punto_mapa,
        nivel_revision = excluded.nivel_revision,
        resultado_criterios = excluded.resultado_criterios,
        requisitos_confirmados = excluded.requisitos_confirmados,
        entra_en_presupuesto = excluded.entra_en_presupuesto,
        independiente = excluded.independiente,
        habitable = excluded.habitable,
        patio = excluded.patio,
        ampliable = excluded.ampliable,
        patio_aviso = excluded.patio_aviso,
        ampliable_aviso = excluded.ampliable_aviso,
        planilla_json = excluded.planilla_json,
        notas = CASE WHEN properties.notas_editadas = 1
          THEN properties.notas ELSE excluded.notas END,
        -- Si cambió la dirección, el punto geocodificado ya no vale.
        geo_lat = CASE WHEN properties.direccion_normalizada IS excluded.direccion_normalizada
          AND properties.zona IS excluded.zona THEN properties.geo_lat END,
        geo_lng = CASE WHEN properties.direccion_normalizada IS excluded.direccion_normalizada
          AND properties.zona IS excluded.zona THEN properties.geo_lng END,
        evaluacion_preferencias = excluded.evaluacion_preferencias,
        motivos_no_cumple = excluded.motivos_no_cumple,
        datos_a_verificar = excluded.datos_a_verificar,
        mi_interes = COALESCE(properties.mi_interes, excluded.mi_interes),
        zona_preferida = excluded.zona_preferida,
        extras_json = excluded.extras_json,
        origen_datos = excluded.origen_datos,
        updated_at = excluded.updated_at
    `);

    const upsertListing = db.prepare(`
      INSERT INTO listings (
        id, source_id, source_listing_id, property_id, url_aviso, url_mapa,
        url_mapa_direccion, operacion, tipo, precio, moneda, direccion_publicada,
        zona, partido, m2_cubiertos, m2_terreno, m2_libres, medidas_lote, ambientes,
        dormitorios, banos, cochera, apto_credito, estado_aviso, alquilada_reservada,
        descripcion, detalles, lat, lng, precision_mapa, nivel_revision, inmobiliaria,
        rol, first_seen_at, last_seen_at, active, raw_ref, extras_json
      ) VALUES (
        @id, @source_id, @source_listing_id, @property_id, @url_aviso, @url_mapa,
        @url_mapa_direccion, 'venta', @tipo, @precio, 'USD', @direccion_publicada,
        @zona, 'Lanús', @m2_cubiertos, @m2_terreno, @m2_libres, @medidas_lote, @ambientes,
        @dormitorios, @banos, @cochera, @apto_credito, @estado_aviso, @alquilada_reservada,
        @descripcion, @detalles, @lat, @lng, @precision_mapa, @nivel_revision, @inmobiliaria,
        @rol, @first_seen_at, @last_seen_at, 1, 'seed', @extras_json
      )
      ON CONFLICT(id) DO UPDATE SET
        source_id = excluded.source_id,
        source_listing_id = excluded.source_listing_id,
        property_id = excluded.property_id,
        url_aviso = excluded.url_aviso,
        url_mapa = excluded.url_mapa,
        url_mapa_direccion = excluded.url_mapa_direccion,
        tipo = excluded.tipo,
        precio = excluded.precio,
        direccion_publicada = excluded.direccion_publicada,
        zona = excluded.zona,
        m2_cubiertos = excluded.m2_cubiertos,
        m2_terreno = excluded.m2_terreno,
        m2_libres = excluded.m2_libres,
        medidas_lote = excluded.medidas_lote,
        ambientes = excluded.ambientes,
        dormitorios = excluded.dormitorios,
        banos = excluded.banos,
        cochera = excluded.cochera,
        apto_credito = excluded.apto_credito,
        estado_aviso = excluded.estado_aviso,
        alquilada_reservada = excluded.alquilada_reservada,
        descripcion = excluded.descripcion,
        detalles = excluded.detalles,
        lat = excluded.lat,
        lng = excluded.lng,
        precision_mapa = excluded.precision_mapa,
        nivel_revision = excluded.nivel_revision,
        inmobiliaria = excluded.inmobiliaria,
        rol = excluded.rol,
        last_seen_at = excluded.last_seen_at,
        active = 1,
        extras_json = excluded.extras_json
      -- Lo que ya se leyó de la web es más nuevo que la planilla.
      WHERE listings.scraped_at IS NULL
    `);

    const link = db.prepare(`
      INSERT INTO listing_properties (listing_id, property_id)
      VALUES (?, ?)
      ON CONFLICT(listing_id, property_id) DO NOTHING
    `);

    for (const row of casas) {
      const id = asInteger(row["ID"]);
      if (id === null) continue;
      summary.propertiesRead += 1;
      const zona = normalizeZone(row["Zona"]);
      if (zona && !zonaConocida(zona)) unknownZones.add(zona);
      const urlAviso = row.__urls?.["Aviso"] ?? null;
      const urlMapa = row.__urls?.["Mapa"] ?? null;
      const urlMapaDireccion = row.__urls?.["Google Maps por dirección"] ?? null;
      if (!urlAviso) summary.urlsMissing += 1;
      const coords =
        extractMapsCoords(urlMapa) ??
        coordsFromColumns(row["Latitud"], row["Longitud"]);
      if (!coords) summary.coordsMissing += 1;
      const payload = {
        id,
        direccion_publicada: asText(row["Dirección publicada"]),
        direccion_normalizada: normalizeAddress(row["Dirección publicada"]),
        zona,
        tipo: asText(row["Tipo de propiedad"]),
        precio_referencia: asNumber(row["Precio (USD)"]),
        ambientes: asInteger(row["Ambientes"]),
        dormitorios: asInteger(row["Dormitorios"]),
        banos: asInteger(row["Baños"]),
        cochera: asText(row["Cochera"]),
        m2_cubiertos: asNumber(row["Metros cubiertos"]),
        m2_terreno: asNumber(row["Terreno o metros totales"]),
        m2_libres: asNumber(row["Metros libres"]),
        medidas_lote: asText(row["Medidas del lote"]),
        apto_credito: asText(row["Apto crédito"]),
        estado_aviso: asText(row["Estado según el aviso"]),
        alquilada_reservada: asText(row["Alquilada o reservada"]),
        dos_o_mas_viviendas: asText(row["Dos o más viviendas"]),
        antiguedad_anios: asNumber(row["Antigüedad (años)"]),
        detalles: asText(row["Detalles del aviso"]),
        inmobiliaria: asText(row["Inmobiliaria"]),
        avisos_unificados: asInteger(row["Avisos unificados"]),
        lat: coords?.lat ?? null,
        lng: coords?.lng ?? null,
        precision_mapa: mapPrecision(row["Punto del mapa"], row["Dirección publicada"]),
        punto_mapa: asText(row["Punto del mapa"]),
        nivel_revision: asText(row["Nivel de revisión"]),
        resultado_criterios: asText(row["Resultado"]),
        requisitos_confirmados: asInteger(row["Requisitos confirmados (de 4)"]),
        entra_en_presupuesto: asText(row["¿Entra en presupuesto?"]),
        independiente: asText(row["¿Independiente, no PH?"]),
        habitable: asText(row["¿Habitable?"]),
        patio: asText(row["¿Patio?"]),
        ampliable: asText(row["¿Se puede ampliar?"]),
        patio_aviso: valorLeido(row, "¿Patio?"),
        ampliable_aviso: valorLeido(row, "¿Se puede ampliar?"),
        notas: asText(row["Mis notas"]),
        evaluacion_preferencias: asText(row["Evaluación según tus preferencias"]),
        motivos_no_cumple: asText(row["Motivos por los que no cumple"]),
        datos_a_verificar: asText(row["Datos a verificar"]),
        mi_interes: asText(row["Mi interés"]),
        zona_preferida: asText(row["¿En zona preferida?"]),
        extras_json: JSON.stringify(extrasOf(row)),
        origen_datos: asText(row["Origen de los datos"]),
        imported_at: now,
        updated_at: now,
      };
      const casa = check(propertySchema, payload, `la casa ${id}`);
      insertProperty.run({
        ...casa,
        planilla_json: JSON.stringify({ ...valoresPlanilla(row), datos: toDatos(payload) }),
      });
      if (existingIds.has(id)) summary.propertiesUpdated += 1;
      else summary.propertiesInserted += 1;

      const sourceId = sourceByName.get(slugify(payload.inmobiliaria ?? "")) ?? null;
      const listingId = `seed:${id}`;
      const listing = {
        id: listingId,
        source_id: sourceId,
        source_listing_id: asText(row["Código del aviso"]),
        property_id: id,
        url_aviso: urlAviso,
        url_mapa: urlMapa,
        url_mapa_direccion: urlMapaDireccion,
        tipo: payload.tipo,
        precio: payload.precio_referencia,
        direccion_publicada: payload.direccion_publicada,
        zona,
        m2_cubiertos: payload.m2_cubiertos,
        m2_terreno: payload.m2_terreno,
        m2_libres: payload.m2_libres,
        medidas_lote: payload.medidas_lote,
        ambientes: payload.ambientes,
        dormitorios: payload.dormitorios,
        banos: payload.banos,
        cochera: payload.cochera,
        apto_credito: payload.apto_credito,
        estado_aviso: payload.estado_aviso,
        alquilada_reservada: payload.alquilada_reservada,
        descripcion: asText(row["Descripción completa"]),
        detalles: payload.detalles,
        lat: payload.lat,
        lng: payload.lng,
        precision_mapa: payload.precision_mapa,
        nivel_revision: payload.nivel_revision,
        inmobiliaria: payload.inmobiliaria,
        rol: "principal",
        first_seen_at: now,
        last_seen_at: now,
        extras_json: JSON.stringify({
          codigo: asText(row["Código del aviso"]),
        }),
      };
      upsertListing.run(check(listingSchema, listing, `el aviso de la casa ${id}`));
      link.run(listingId, id);
    }

    // La planilla repone su selección, salvo en lo que el usuario ya cambió desde la app.
    db.exec(`
      UPDATE properties SET shortlist = 0 WHERE shortlist_editada = 0;
      UPDATE properties SET candidata = 0;
      DELETE FROM shortlist;
      DELETE FROM candidates;
    `);
    const markShortlist = db.prepare(`
      UPDATE properties SET
        shortlist = CASE WHEN shortlist_editada = 1 THEN shortlist ELSE 1 END,
        shortlist_orden = ?,
        por_que = CASE WHEN por_que_editado = 1 THEN por_que ELSE ? END,
        que_preguntar = CASE WHEN que_preguntar_editado = 1 THEN que_preguntar ELSE ? END,
        updated_at = ?
      WHERE id = ?
    `);
    const upsertShortlist = db.prepare(`
      INSERT INTO shortlist (property_id, orden, seleccion, por_que, que_preguntar, extras_json)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(property_id) DO UPDATE SET
        orden = excluded.orden,
        seleccion = excluded.seleccion,
        por_que = excluded.por_que,
        que_preguntar = excluded.que_preguntar,
        extras_json = excluded.extras_json
    `);
    shortlistRows.forEach((row, index) => {
      const id = asInteger(row["ID"]);
      if (id === null) return;
      const porQue = asText(row["Por qué"]);
      const quePreguntar = asText(row["Qué preguntar"]);
      markShortlist.run(index + 1, porQue, quePreguntar, now, id);
      upsertShortlist.run(
        id,
        index + 1,
        asText(row["Selección"]),
        porQue,
        quePreguntar,
        JSON.stringify(rowWithoutUrls(row)),
      );
      summary.shortlist += 1;
    });

    const markCandidate = db.prepare(
      "UPDATE properties SET candidata = 1, updated_at = ? WHERE id = ?",
    );
    const upsertCandidate = db.prepare(`
      INSERT INTO candidates (property_id, orden, evaluacion, extras_json)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(property_id) DO UPDATE SET
        orden = excluded.orden,
        evaluacion = excluded.evaluacion,
        extras_json = excluded.extras_json
    `);
    candidateRows.forEach((row, index) => {
      const id = asInteger(row["ID"]);
      if (id === null) return;
      markCandidate.run(now, id);
      upsertCandidate.run(
        id,
        index + 1,
        asText(row["Evaluación según tus preferencias"]),
        JSON.stringify(rowWithoutUrls(row)),
      );
      summary.candidates += 1;
    });

    const extraIds = new Set<string>();
    extraRows.forEach((row, index) => {
      const propertyId = asInteger(row["ID de la propiedad"]);
      if (propertyId === null) return;
      const inmobiliaria = asText(row["Inmobiliaria"]);
      const url = row.__urls?.["Aviso adicional"] ?? null;
      // La URL identifica el aviso aunque la planilla cambie de orden.
      const listingId = `seed-extra:${propertyId}:${url ? shortHash(url) : index + 1}`;
      extraIds.add(listingId);
      const listing = {
        id: listingId,
        source_id: sourceByName.get(slugify(inmobiliaria ?? "")) ?? null,
        source_listing_id: null,
        property_id: propertyId,
        url_aviso: url,
        url_mapa: null,
        url_mapa_direccion: null,
        tipo: null,
        precio: priceFromDetail(row["Detalle"]),
        direccion_publicada: asText(row["Dirección"]),
        zona: null,
        m2_cubiertos: null,
        m2_terreno: null,
        m2_libres: null,
        medidas_lote: null,
        ambientes: null,
        dormitorios: null,
        banos: null,
        cochera: null,
        apto_credito: null,
        estado_aviso: null,
        alquilada_reservada: null,
        descripcion: null,
        detalles: asText(row["Detalle"]),
        lat: null,
        lng: null,
        precision_mapa: null,
        nivel_revision: null,
        inmobiliaria,
        rol: "adicional",
        first_seen_at: now,
        last_seen_at: now,
        extras_json: JSON.stringify(rowWithoutUrls(row)),
      };
      upsertListing.run(check(listingSchema, listing, `el aviso adicional ${index + 1}`));
      link.run(listingId, propertyId);
      summary.extraListings += 1;
    });
    removeStaleExtras(db, extraIds);

    const upsertCriterion = db.prepare(`
      INSERT INTO criteria (key, label, value, value_number, description, grupo, valor_planilla)
      VALUES (@key, @label, @value, @valueNumber, @description, @grupo, @valueNumber)
      ON CONFLICT(key) DO UPDATE SET
        label = excluded.label,
        -- Un valor distinto al de la planilla lo eligió el usuario: se respeta.
        value = CASE WHEN criteria.value_number IS criteria.valor_planilla
          THEN excluded.value ELSE criteria.value END,
        value_number = CASE WHEN criteria.value_number IS criteria.valor_planilla
          THEN excluded.value_number ELSE criteria.value_number END,
        valor_planilla = excluded.valor_planilla,
        description = excluded.description,
        grupo = excluded.grupo
    `);
    for (const criterion of extractCriteria(criterios)) {
      check(criterionSchema, criterion, `el criterio "${criterion.label}"`);
      upsertCriterion.run(criterion);
      summary.criteria += 1;
    }

    const upsertDoc = db.prepare(`
      INSERT INTO seed_documents (id, title, content_json)
      VALUES (?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        title = excluded.title,
        content_json = excluded.content_json
    `);
    upsertDoc.run("resumen", "Resumen", JSON.stringify(resumen));
    upsertDoc.run("plan-de-compra", "Plan de compra", JSON.stringify(plan));
    upsertDoc.run("criterios-texto", "Criterios", JSON.stringify(criterios));

    summary.unknownZones = [...unknownZones].sort();
    // Base recién creada: se recuperan las notas y marcas guardadas en el JSON.
    if (existingIds.size === 0) {
      summary.marksRestored = restoreMarks(db);
      restoreCriteria(db);
    }
    restoreSources(db);
    restaurarCola(db);
    consolidar(db);
    recalculate(db);
    restaurarDecisiones(db);
    agruparDuplicados(db);
    actualizarCola(db);

    db.prepare(
      "INSERT INTO import_runs (started_at, finished_at, source_file, summary_json) VALUES (?, ?, ?, ?)",
    ).run(now, new Date().toISOString(), SEED_XLSX_PATH, JSON.stringify(summary));
  });

  run();
  return summary;
}

/** El valor escrito a mano en la planilla sale del aviso. Una fórmula lo deja en null. */
function valorLeido(row: Row, column: string): string | null {
  return row.__formulas?.has(column) ? null : asText(row[column]);
}

function valoresPlanilla(row: Row): Omit<PlanillaValues, "datos"> {
  return {
    resultado: asText(row["Resultado"]),
    requisitosConfirmados: asInteger(row["Requisitos confirmados (de 4)"]),
    entraEnPresupuesto: asText(row["¿Entra en presupuesto?"]),
    patio: asText(row["¿Patio?"]),
    ampliable: asText(row["¿Se puede ampliar?"]),
  };
}

function shortHash(value: string): string {
  return createHash("sha1").update(value).digest("hex").slice(0, 12);
}

function removeStaleExtras(db: Database.Database, current: Set<string>): void {
  const stored = db.prepare("SELECT id FROM listings WHERE rol = 'adicional'").all() as {
    id: string;
  }[];
  const unlink = db.prepare("DELETE FROM listing_properties WHERE listing_id = ?");
  const remove = db.prepare("DELETE FROM listings WHERE id = ?");
  for (const { id } of stored) {
    if (!id.startsWith("seed-extra:") || current.has(id)) continue;
    unlink.run(id);
    remove.run(id);
  }
}

function readTable(workbook: ExcelJS.Workbook, sheetName: string, headerRow: number): Row[] {
  const sheet = workbook.getWorksheet(sheetName);
  if (!sheet) throw new Error(`Falta la pestaña ${sheetName}`);
  const headers: string[] = [];
  sheet.getRow(headerRow).eachCell({ includeEmpty: true }, (cell, column) => {
    headers[column] = asText(cellRaw(cell)) ?? `col_${column}`;
  });
  const rows: Row[] = [];
  for (let rowNumber = headerRow + 1; rowNumber <= sheet.rowCount; rowNumber += 1) {
    const excelRow = sheet.getRow(rowNumber);
    const row: Row = { __urls: {}, __formulas: new Set() };
    let hasValue = false;
    for (let column = 1; column < headers.length; column += 1) {
      const header = headers[column];
      if (!header) continue;
      const cell = excelRow.getCell(column);
      const raw = cellRaw(cell);
      if (raw !== null && raw !== undefined && raw !== "") hasValue = true;
      row[header] = raw;
      const url = cellUrl(cell);
      if (url) row.__urls![header] = url;
      if (cell.formula) row.__formulas!.add(header);
    }
    if (hasValue) rows.push(row);
  }
  return rows;
}

function readLoose(workbook: ExcelJS.Workbook, sheetName: string): unknown[][] {
  const sheet = workbook.getWorksheet(sheetName);
  if (!sheet) return [];
  const rows: unknown[][] = [];
  sheet.eachRow((excelRow) => {
    const values: unknown[] = [];
    excelRow.eachCell({ includeEmpty: true }, (cell, column) => {
      values[column - 1] = cellRaw(cell);
    });
    rows.push(values);
  });
  return rows;
}

function extrasOf(row: Row): Record<string, unknown> {
  const extras: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    if (key.startsWith("__") || PROPERTY_EXTRA_SKIP.has(key)) continue;
    if (value === null || value === undefined || value === "") continue;
    extras[key] = value;
  }
  if (row.__urls?.["Google Maps por dirección"]) {
    extras["url_mapa_direccion"] = row.__urls["Google Maps por dirección"];
  }
  return extras;
}

function rowWithoutUrls(row: Row): Record<string, unknown> {
  const copy: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    if (key.startsWith("__")) continue;
    copy[key] = value;
  }
  if (row.__urls) copy.urls = row.__urls;
  return copy;
}

function coordsFromColumns(
  latValue: unknown,
  lngValue: unknown,
): { lat: number; lng: number } | null {
  const lat = asNumber(latValue);
  const lng = asNumber(lngValue);
  if (lat === null || lng === null) return null;
  return { lat, lng };
}

function looksLikeAddress(value: unknown): boolean {
  const text = asText(value) ?? "";
  return /av\.|calle|escalada|lan[uú]s/i.test(text);
}

function priceFromDetail(value: unknown): number | null {
  const text = asText(value);
  if (!text) return null;
  const match = text.match(/USD\s*([0-9.]+)/i);
  return match ? asNumber(match[1]) : null;
}

function extractCriteria(rows: unknown[][]): {
  key: string;
  label: string;
  value: string | null;
  valueNumber: number | null;
  description: string | null;
  grupo: string;
}[] {
  const wanted = new Map<string, string>([
    ["precio-maximo-usd", "precio_maximo_usd"],
    ["metros-libres-para-dar-el-patio-por-confirmado", "metros_libres_patio_confirmado"],
    ["metros-libres-por-debajo-de-los-cuales-no-hay-patio", "metros_libres_sin_patio"],
    ["metros-libres-para-dar-la-ampliacion-por-confirmada", "metros_libres_ampliacion"],
    ["gastos-de-compra-del-precio", "gastos_compra_pct"],
    ["gastos-de-compra-estimados-en-el-informe-del-precio", "gastos_compra_informe_pct"],
  ]);
  const found: ReturnType<typeof extractCriteria> = [];
  let grupo = "busqueda";
  for (const row of rows) {
    const label = asText(row[0]);
    if (!label) continue;
    const folded = slugify(label);
    if (label.toLowerCase().includes("presupuesto y gastos")) grupo = "ahorro";
    const key = wanted.get(folded);
    if (!key) continue;
    const numeric = asNumber(row[1]);
    found.push({
      key,
      label,
      value: asText(row[1]),
      valueNumber: numeric,
      description: asText(row[2]),
      grupo,
    });
  }
  return found;
}

function writeSeedCsv(fileName: string, rows: Row[]): void {
  fs.mkdirSync(SEED_DIR, { recursive: true });
  if (rows.length === 0) return;
  const headers = Object.keys(rows[0]).filter((key) => !key.startsWith("__"));
  const urlHeaders = new Set<string>();
  for (const row of rows) {
    for (const key of Object.keys(row.__urls ?? {})) urlHeaders.add(`url:${key}`);
  }
  const allHeaders = [...headers, ...urlHeaders];
  const lines = [allHeaders.map(csvEscape).join(",")];
  for (const row of rows) {
    const values = headers.map((header) => csvEscape(row[header]));
    for (const header of urlHeaders) {
      const key = header.slice(4);
      values.push(csvEscape(row.__urls?.[key] ?? ""));
    }
    lines.push(values.join(","));
  }
  fs.writeFileSync(path.join(SEED_DIR, fileName), `${lines.join("\n")}\n`, "utf8");
}

function writeCriteriaCsv(rows: unknown[][]): void {
  const table: Row[] = rows
    .filter((row) => row.some((cell) => cell !== null && cell !== undefined && cell !== ""))
    .map((row) => ({
      criterio: row[0] ?? "",
      valor: row[1] ?? "",
      uso: row[2] ?? "",
    }));
  writeSeedCsv("criterios.csv", table);
}

function csvEscape(value: unknown): string {
  if (value === null || value === undefined) return "";
  const text =
    value instanceof Date
      ? value.toISOString()
      : typeof value === "object"
        ? JSON.stringify(value)
        : String(value);
  if (/[",\n\r]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}
