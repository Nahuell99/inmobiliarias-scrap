import type Database from "better-sqlite3";
import type { ActualizacionesPayload } from "../domain/actualizacion.js";
import { quienEscribe } from "./turno.js";

export function leerActualizaciones(db: Database.Database): ActualizacionesPayload {
  const filas = db
    .prepare("SELECT id, started_at inicio, resumen_json resumen FROM updates ORDER BY id DESC LIMIT 15")
    .all() as { id: number; inicio: string; resumen: string | null }[];
  return {
    enCurso: quienEscribe(),
    actualizaciones: filas.map((fila) => ({ ...fila, resumen: fila.resumen === null ? null : JSON.parse(fila.resumen) })),
  };
}
