import type Database from "better-sqlite3";
import { ponerCriteriosEnBlanco, restoreCriteria } from "../db/criteria.js";
import { actualizarCola } from "../db/directorio.js";
import { restoreSources } from "../db/sources.js";

/** Prepara la base sin planilla: criterios en blanco y directorio de inmobiliarias. No toca lo que ya haya. */
export function empezarSinPlanilla(db: Database.Database): { fuentes: number } {
  db.transaction(() => {
    if (ponerCriteriosEnBlanco(db)) restoreCriteria(db);
    restoreSources(db);
    actualizarCola(db);
  })();
  return { fuentes: db.prepare("SELECT COUNT(*) FROM sources").pluck().get() as number };
}
