import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type Database from "better-sqlite3";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { openDatabase } from "../src/db/client.js";
import {
  backupCriteria,
  compareWithPlanilla,
  loadCriteria,
  recalculate,
  restoreCriteria,
  saveCriteria,
} from "../src/db/criteria.js";
import { patchProperty, readMarks, restoreMarks, saveMarks } from "../src/db/marks.js";
import { loadCatalog, loadProperty } from "../src/export/catalog.js";
import { importSeed } from "../src/import/seed.js";

vi.mock("../src/db/criteria.js", async (original) => {
  const real = await original<typeof import("../src/db/criteria.js")>();
  return { ...real, restoreCriteria: vi.fn() };
});
// Las marcas y los criterios reales del usuario no participan de las pruebas.
vi.mock("../src/db/marks.js", async (original) => {
  const real = await original<typeof import("../src/db/marks.js")>();
  return { ...real, restoreMarks: vi.fn(() => 0) };
});

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "casa-"));
let db: Database.Database;
let shortlist: number[];
let otra: number;

beforeAll(async () => {
  db = openDatabase(path.join(dir, "a.sqlite"));
  await importSeed(db);
  const ids = (sql: string) => (db.prepare(sql).all() as { id: number }[]).map((row) => row.id);
  shortlist = ids("SELECT id FROM properties WHERE shortlist = 1 ORDER BY shortlist_orden");
  [otra] = ids("SELECT id FROM properties WHERE shortlist = 0 LIMIT 1");
}, 60_000);

afterAll(() => {
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("importación de la planilla", () => {
  it("carga los conteos conocidos", () => {
    const { properties } = loadCatalog(db);
    expect(properties).toHaveLength(2159);
    expect(shortlist).toHaveLength(41);
    expect(properties.filter((p) => p.resultado === "Cumple según el aviso")).toHaveLength(56);
    expect(properties.find((p) => p.direccion === "Medeiros 3130")?.costoConGastos).toBe(96565);
  });

  it("no guarda fórmulas sin resolver", () => {
    const { n } = db
      .prepare(`SELECT COUNT(*) AS n FROM properties WHERE extras_json LIKE '%"formula"%'`)
      .get() as { n: number };
    expect(n).toBe(0);
  });

  it("reimportar conserva todo lo que editó el usuario y no duplica", async () => {
    const [editada, sacada, intacta] = shortlist;
    const original = loadProperty(db, intacta);
    patchProperty(db, editada, { notas: "nota", porQue: "mi motivo", quePreguntar: "", favorita: true });
    patchProperty(db, sacada, { shortlist: false, descartada: true });
    patchProperty(db, otra, { shortlist: true, porQue: "agregada" });
    db.prepare("UPDATE properties SET geo_lat = -34.7, geo_lng = -58.4 WHERE id = ?").run(otra);
    const listings = db.prepare("SELECT id FROM listings ORDER BY id").all();

    const summary = await importSeed(db);

    expect(summary).toMatchObject({ propertiesInserted: 0, propertiesUpdated: 2159 });
    expect(db.prepare("SELECT id FROM listings ORDER BY id").all()).toEqual(listings);
    expect(loadProperty(db, editada)).toMatchObject({
      notas: "nota",
      porQue: "mi motivo",
      quePreguntar: null,
      favorita: true,
      shortlist: true,
    });
    expect(loadProperty(db, sacada)).toMatchObject({ shortlist: false, descartada: true });
    expect(loadProperty(db, otra)).toMatchObject({ shortlist: true, porQue: "agregada" });
    expect(loadProperty(db, intacta)).toEqual(original);
    expect(db.prepare("SELECT geo_lat FROM properties WHERE id = ?").get(otra)).toEqual({ geo_lat: -34.7 });
  }, 60_000);

  it("el motor reproduce la planilla sin diferencias", () => {
    expect(compareWithPlanilla(db)).toEqual([]);
    const candidatas = db
      .prepare("SELECT id FROM properties WHERE candidata = 1 ORDER BY id")
      .all();
    expect(candidatas).toEqual(
      db.prepare("SELECT property_id AS id FROM candidates ORDER BY id").all(),
    );
  });

  it("cambiar el tope recalcula, sobrevive a reimportar y se puede deshacer", async () => {
    const { planilla } = loadCriteria(db);
    const antes = loadCatalog(db).properties.map((p) => p.resultado);
    saveCriteria(db, { ...planilla, precioMaximo: 80_000 });
    const { conteo, cambios } = recalculate(db);
    expect(conteo["Fuera de presupuesto"]).toBeGreaterThan(387);
    expect(conteo["No cumple"]).toBe(902);
    expect(cambios["Cumple según el aviso → Fuera de presupuesto"]).toBeGreaterThan(0);

    await importSeed(db);
    expect(loadCriteria(db)).toEqual({ actuales: { ...planilla, precioMaximo: 80_000 }, planilla });
    expect(loadCatalog(db).properties.find((p) => p.direccion === "Medeiros 3130")).toMatchObject({
      resultado: "Fuera de presupuesto",
      costoConGastos: 96565,
    });
    // La comparación usa los criterios de la planilla, no los elegidos.
    expect(compareWithPlanilla(db)).toEqual([]);

    const file = path.join(dir, "criterios.json");
    backupCriteria(db, file);
    expect(JSON.parse(fs.readFileSync(file, "utf8"))).toEqual({ ...planilla, precioMaximo: 80_000 });

    saveCriteria(db, planilla);
    recalculate(db);
    expect(loadCatalog(db).properties.map((p) => p.resultado)).toEqual(antes);

    const real = await vi.importActual<typeof import("../src/db/criteria.js")>("../src/db/criteria.js");
    real.restoreCriteria(db, file);
    expect(loadCriteria(db).actuales.precioMaximo).toBe(80_000);
    saveCriteria(db, planilla);
    recalculate(db);
  }, 60_000);

  it("las marcas se pueden recuperar en una base nueva", async () => {
    const file = path.join(dir, "marcas.json");
    saveMarks(db, file);
    const real = await vi.importActual<typeof import("../src/db/marks.js")>("../src/db/marks.js");
    const nueva = openDatabase(path.join(dir, "b.sqlite"));
    await importSeed(nueva);
    expect(readMarks(nueva)).toEqual({});
    expect(real.restoreMarks(nueva, file)).toBe(3);
    expect(readMarks(nueva)).toEqual(readMarks(db));
    nueva.close();
    expect(restoreMarks).toHaveBeenCalled();
    expect(restoreCriteria).toHaveBeenCalled();
  }, 60_000);
});
