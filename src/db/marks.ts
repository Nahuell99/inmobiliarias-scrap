import fs from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";
import type { PropertyPatch } from "../domain/catalog.js";
import { propertyPatchSchema } from "../domain/schema.js";
import { DATA_DIR } from "./client.js";

/** Copia legible de lo que cargó el usuario. Alcanza para rehacer la base sin perderlo. */
export const MARKS_JSON = path.join(DATA_DIR, "user", "marcas.json");

const TEXT_COLUMNS = {
  notas: ["notas", "notas_editadas"],
  porQue: ["por_que", "por_que_editado"],
  quePreguntar: ["que_preguntar", "que_preguntar_editado"],
} as const;

export function patchProperty(db: Database.Database, id: number, patch: PropertyPatch): boolean {
  const run = db.transaction(() => {
    if (!db.prepare("SELECT 1 FROM properties WHERE id = ?").get(id)) return false;
    const now = new Date().toISOString();

    for (const [key, [column, flag]] of Object.entries(TEXT_COLUMNS)) {
      const value = patch[key as keyof typeof TEXT_COLUMNS];
      if (value === undefined) continue;
      db.prepare(
        `UPDATE properties SET ${column} = ?, ${flag} = 1, updated_at = ? WHERE id = ?`,
      ).run(value?.trim() || null, now, id);
    }
    for (const column of ["favorita", "descartada"] as const) {
      const value = patch[column];
      if (value === undefined) continue;
      db.prepare(`UPDATE properties SET ${column} = ?, updated_at = ? WHERE id = ?`).run(
        value ? 1 : 0,
        now,
        id,
      );
    }
    if (patch.shortlist !== undefined) {
      db.prepare(
        `UPDATE properties
         SET shortlist = @on,
             shortlist_editada = 1,
             shortlist_orden = CASE WHEN @on = 1 THEN COALESCE(
               shortlist_orden,
               (SELECT COALESCE(MAX(shortlist_orden), 0) + 1 FROM properties)
             ) ELSE shortlist_orden END,
             updated_at = @now
         WHERE id = @id`,
      ).run({ on: patch.shortlist ? 1 : 0, now, id });
    }
    return true;
  });
  return run();
}

type MarkRow = {
  id: number;
  notas: string | null;
  notas_editadas: number;
  favorita: number;
  descartada: number;
  shortlist: number;
  shortlist_editada: number;
  por_que: string | null;
  por_que_editado: number;
  que_preguntar: string | null;
  que_preguntar_editado: number;
};

export function readMarks(db: Database.Database): Record<string, PropertyPatch> {
  const rows = db
    .prepare(
      `SELECT id, notas, notas_editadas, favorita, descartada, shortlist, shortlist_editada,
              por_que, por_que_editado, que_preguntar, que_preguntar_editado
       FROM properties
       WHERE notas_editadas + favorita + descartada + shortlist_editada
             + por_que_editado + que_preguntar_editado > 0
       ORDER BY id`,
    )
    .all() as MarkRow[];
  return Object.fromEntries(
    rows.map((row) => {
      const mark: PropertyPatch = {};
      if (row.notas_editadas) mark.notas = row.notas;
      if (row.favorita) mark.favorita = true;
      if (row.descartada) mark.descartada = true;
      if (row.shortlist_editada) mark.shortlist = Boolean(row.shortlist);
      if (row.por_que_editado) mark.porQue = row.por_que;
      if (row.que_preguntar_editado) mark.quePreguntar = row.que_preguntar;
      return [String(row.id), mark];
    }),
  );
}

export function saveMarks(db: Database.Database, file = MARKS_JSON): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.tmp`;
  const marks = { ...pendingMarks(db, file), ...readMarks(db) };
  fs.writeFileSync(temporary, `${JSON.stringify(marks, null, 2)}\n`, "utf8");
  fs.renameSync(temporary, file);
}

/** Marcas de casas que la base todavía no tiene, como las que falta volver a leer de la web. */
function pendingMarks(db: Database.Database, file: string): Record<string, unknown> {
  if (!fs.existsSync(file)) return {};
  const saved = JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, unknown>;
  const exists = db.prepare("SELECT 1 FROM properties WHERE id = ?");
  return Object.fromEntries(Object.entries(saved).filter(([id]) => !exists.get(Number(id))));
}

/** Recupera las marcas de una casa que acaba de volver a la base. */
export function restoreMarkOf(db: Database.Database, id: number, file = MARKS_JSON): void {
  if (!fs.existsSync(file)) return;
  const mark = (JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, unknown>)[String(id)];
  if (mark) patchProperty(db, id, propertyPatchSchema.parse(mark));
}

/** Vuelve a aplicar las marcas guardadas. Se usa al rehacer la base desde cero. */
export function restoreMarks(db: Database.Database, file = MARKS_JSON): number {
  if (!fs.existsSync(file)) return 0;
  const marks = JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, unknown>;
  let restored = 0;
  for (const [id, mark] of Object.entries(marks)) {
    if (patchProperty(db, Number(id), propertyPatchSchema.parse(mark))) restored += 1;
  }
  return restored;
}
