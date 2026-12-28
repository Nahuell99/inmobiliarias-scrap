import fs from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";
import { PRINCIPAL } from "../domain/mercados.js";
import { sourceSchema } from "../domain/schema.js";
import { DATA_DIR } from "./client.js";

/** Diagnóstico de cada web y fuentes que no están en la planilla. Se versiona. */
export const FUENTES_JSON = path.join(DATA_DIR, "fuentes.json");

export type SourceRow = {
  id: string;
  nombre: string;
  web: string | null;
  familia: string;
  modo: string;
  estado: string;
  adapter_id: string | null;
  diagnosticada_at: string | null;
  diagnostico: string | null;
  /** Lo que se averiguó a mano de la web. */
  nota?: string | null;
  /** El mercado donde está la inmobiliaria. Sus avisos pueden ser de otro. Por defecto, el principal. */
  market_id?: string;
  /** Null si nunca se corrió. No se versiona. */
  ultima_corrida?: string | null;
};

const COLUMNAS = "id, nombre, web, familia, modo, estado, adapter_id, diagnosticada_at, diagnostico, nota, market_id";

export function listSources(db: Database.Database): SourceRow[] {
  return db.prepare(`SELECT ${COLUMNAS}, ultima_corrida FROM sources ORDER BY nombre COLLATE NOCASE`).all() as SourceRow[];
}

export function getSource(db: Database.Database, id: string): SourceRow | null {
  return (db.prepare(`SELECT ${COLUMNAS}, ultima_corrida FROM sources WHERE id = ?`).get(id) as SourceRow) ?? null;
}

/** Alta o cambio de una fuente. Lo que cargó la planilla (teléfono, redes) no se toca. */
export function upsertSource(db: Database.Database, source: SourceRow): void {
  sourceSchema.parse(source);
  db.prepare(
    `INSERT INTO sources (${COLUMNAS})
     VALUES (@id, @nombre, @web, @familia, @modo, @estado, @adapter_id, @diagnosticada_at, @diagnostico, @nota, @market_id)
     ON CONFLICT(id) DO UPDATE SET
       web = COALESCE(sources.web, excluded.web), familia = excluded.familia, modo = excluded.modo,
       adapter_id = excluded.adapter_id, diagnosticada_at = excluded.diagnosticada_at,
       diagnostico = excluded.diagnostico, nota = excluded.nota`,
  ).run({ ...source, nota: source.nota ?? null, market_id: source.market_id ?? PRINCIPAL.id });
}

export function saveSources(db: Database.Database, file = FUENTES_JSON): void {
  const rows = listSources(db)
    .filter((row) => row.diagnosticada_at !== null)
    .map(({ ultima_corrida: _, ...row }) => row);
  fs.writeFileSync(file, `${JSON.stringify(rows, null, 1)}\n`, "utf8");
}

/** Recupera los diagnósticos y las fuentes agregadas al rehacer la base. */
export function restoreSources(db: Database.Database, file = FUENTES_JSON): void {
  if (!fs.existsSync(file)) return;
  for (const row of JSON.parse(fs.readFileSync(file, "utf8")) as SourceRow[]) {
    const actual = getSource(db, row.id);
    if (!actual?.diagnosticada_at) upsertSource(db, row);
  }
}
