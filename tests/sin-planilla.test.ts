import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { openDatabase } from "../src/db/client.js";
import { loadCriteria, saveCriteria } from "../src/db/criteria.js";
import { listSources } from "../src/db/sources.js";
import { CRITERIOS_INICIALES, empezarSinPlanilla } from "../src/import/sin-planilla.js";

it("sin planilla deja listos los criterios y el directorio, y repetirlo no pisa nada", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sin-planilla-"));
  const db = openDatabase(path.join(dir, "a.sqlite"));
  try {
    expect(empezarSinPlanilla(db).fuentes).toBeGreaterThan(100);
    expect(loadCriteria(db).planilla).toEqual(CRITERIOS_INICIALES);
    expect(listSources(db).filter((fuente) => fuente.adapter_id !== null).length).toBeGreaterThan(80);
    saveCriteria(db, { ...CRITERIOS_INICIALES, precioMaximo: 70_000 });
    empezarSinPlanilla(db);
    expect(loadCriteria(db).actuales.precioMaximo).toBe(70_000);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
