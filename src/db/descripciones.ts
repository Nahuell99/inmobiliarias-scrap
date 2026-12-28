import type Database from "better-sqlite3";

/** La primera descripción de cada casa, empezando por su aviso principal. */
export function leerDescripciones(db: Database.Database, ids: number[] | null = null): Map<number, string> {
  const filas = db
    .prepare(
      `SELECT property_id, descripcion FROM listings
       WHERE property_id IS NOT NULL AND descripcion IS NOT NULL AND descripcion <> ''
         AND (@ids IS NULL OR property_id IN (SELECT value FROM json_each(@ids)))
       ORDER BY CASE rol WHEN 'principal' THEN 1 ELSE 0 END, id DESC`,
    )
    .all({ ids: ids && JSON.stringify(ids) }) as { property_id: number; descripcion: string }[];
  return new Map(filas.map((fila) => [fila.property_id, fila.descripcion]));
}
