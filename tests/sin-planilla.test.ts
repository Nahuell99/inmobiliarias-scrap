import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { openDatabase } from "../src/db/client.js";
import { loadCriteria, saveCriteria, sincronizarCriterios } from "../src/db/criteria.js";
import { listSources } from "../src/db/sources.js";
import { CRITERIOS_EN_BLANCO } from "../src/domain/criteria.js";
import { empezarSinPlanilla } from "../src/import/sin-planilla.js";
import { baseDePrueba } from "./base.js";

// El archivo de criterios de quien corre las pruebas no tiene que influir.
const existe = fs.existsSync;
afterEach(() => vi.restoreAllMocks());

it("sin planilla deja listos los criterios y el directorio, y repetirlo no pisa nada", () => {
  vi.spyOn(fs, "existsSync").mockImplementation((ruta) => !String(ruta).endsWith("criterios.json") && existe(ruta));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sin-planilla-"));
  const db = openDatabase(path.join(dir, "a.sqlite"));
  try {
    expect(empezarSinPlanilla(db).fuentes).toBeGreaterThan(100);
    expect(loadCriteria(db)).toEqual({ actuales: CRITERIOS_EN_BLANCO, planilla: CRITERIOS_EN_BLANCO });
    expect(listSources(db).filter((fuente) => fuente.adapter_id !== null).length).toBeGreaterThan(80);
    saveCriteria(db, { ...CRITERIOS_EN_BLANCO, precioMaximo: 70_000 });
    empezarSinPlanilla(db);
    expect(loadCriteria(db).actuales.precioMaximo).toBe(70_000);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

it("crea criterios.json si falta, y aplica lo que se edite a mano", () => {
  const { db, dir, cerrar } = baseDePrueba();
  const archivo = path.join(dir, "criterios.json");
  const leer = () => JSON.parse(fs.readFileSync(archivo, "utf8")) as Record<string, unknown>;
  try {
    db.prepare("INSERT INTO properties (id, market_id, partido, precio_referencia, origen, imported_at, updated_at) VALUES (1, 'lanus', 'Lanús', 60000, 'scrape', '', '')").run();
    db.prepare("INSERT INTO listings (id, property_id, operacion, rol, descripcion, first_seen_at, last_seen_at, active) VALUES ('a', 1, 'venta', 'principal', 'Parque con piscina', '', '', 1)").run();
    expect(sincronizarCriterios(db, archivo)).toBe(false);
    // Una base de antes sigue exigiendo los cuatro requisitos.
    expect(leer()).toMatchObject({ precioMaximo: 100_000, obligatorios: ["independiente", "habitable", "patio", "ampliable"] });

    // Un archivo viejo o incompleto cambia solo lo que nombra.
    fs.writeFileSync(archivo, JSON.stringify({ obligatorios: [], rasgos: [{ nombre: "Pileta", palabras: ["pileta", "piscina"], obligatorio: true }] }));
    expect(sincronizarCriterios(db, archivo)).toBe(true);
    expect(db.prepare("SELECT resultado_criterios r, rasgos_json j FROM properties").get()).toEqual({ r: "Cumple según el aviso", j: '{"pileta":"Sí"}' });
    expect(leer()).toMatchObject({ precioMaximo: 100_000, rasgos: [{ nombre: "Pileta", excepto: [] }] });

    fs.writeFileSync(archivo, '{"obligatorios": ["barato"]}');
    expect(() => sincronizarCriterios(db, archivo)).toThrow(/No se entiende .*obligatorios/);
    expect(loadCriteria(db).actuales.obligatorios).toEqual([]);
  } finally {
    cerrar();
  }
});
