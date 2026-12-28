import fs from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { moverCola, restaurarCola } from "../src/db/cola.js";
import { actualizarCola, leerCola, leerDirectorio } from "../src/db/directorio.js";
import { getSource, upsertSource } from "../src/db/sources.js";
import { leerRespuesta, pedidoDeAyuda, type AccionCola } from "../src/domain/cola.js";
import { Almacen, consolidar } from "../src/scrape/guardar.js";
import { recalculate } from "../src/db/criteria.js";
import { avisoDe, baseDePrueba } from "./base.js";

let db: Database.Database;
let dir: string;
let cerrar: () => void;
const AVISO = { url: "https://www.instagram.com/p/abc/", direccion: "Tucumán 2710", zona: "Lanús Este", tipo: "Casa", precioUsd: 85_000, m2Cubiertos: 80, m2Terreno: 200 };

const mover = (id: number, accion: AccionCola, resultado?: unknown) =>
  moverCola(db, id, accion, resultado, { quien: "ia", archivo: path.join(dir, "cola.json"), archivoCasas: path.join(dir, "casas.json") });
const entrada = (clave: string) => {
  const id = db.prepare("SELECT id FROM ai_queue WHERE clave = ?").pluck().get(clave) as number;
  return leerCola(db).find((fila) => fila.id === id)!;
};
const registrar = (base: Database.Database) => {
  for (const id of ["garcia", "lopez"]) {
    upsertSource(base, {
      id, nombre: id, web: null, familia: "red_social", modo: "ia", estado: "pendiente", adapter_id: null, diagnosticada_at: null, diagnostico: null,
    });
  }
};

beforeEach(() => {
  ({ db, dir, cerrar } = baseDePrueba());
  registrar(db);
  actualizarCola(db);
});
afterEach(() => cerrar());

describe("cola", () => {
  it("un resultado entra al catálogo recién cuando se acepta", () => {
    const { id } = entrada("fuente:garcia");
    mover(id, "tomar");
    mover(id, "cargar", { nota: "Publica en Instagram", avisos: [AVISO] });
    expect(db.prepare("SELECT COUNT(*) FROM listings").pluck().get()).toBe(0);
    mover(id, "aceptar");
    expect(db.prepare("SELECT direccion_publicada d, zona, precio_referencia p, nivel_revision n, resultado_criterios IS NOT NULL r FROM properties").all()).toEqual([
      { d: "Tucumán 2710", zona: "Lanús Este", p: 85_000, n: "Cargado con ayuda", r: 1 },
    ]);
    expect(entrada("fuente:garcia")).toMatchObject({ estado: "aceptada", quien: "ia" });
    expect(leerDirectorio(db).find((fuente) => fuente.id === "garcia")).toMatchObject({ situacion: "con_ayuda", casas: 1 });
    // Resolver una no toca a las demás.
    expect(entrada("fuente:lopez").estado).toBe("pendiente");
  });

  it("se puede reabrir y volver a cargar sin duplicar", () => {
    const { id } = entrada("fuente:garcia");
    mover(id, "cargar", { avisos: [AVISO, { ...AVISO, url: "https://www.instagram.com/p/def/", direccion: "Salta 300" }] });
    mover(id, "aceptar");
    mover(id, "reabrir");
    mover(id, "cargar", { completo: true, avisos: [{ ...AVISO, precioUsd: 80_000 }] });
    mover(id, "aceptar");
    expect(db.prepare("SELECT clave, precio, active FROM listings ORDER BY clave").all()).toEqual([
      { clave: "instagram.com:p/abc", precio: 80_000, active: 1 },
      { clave: "instagram.com:p/def", precio: 85_000, active: 0 },
    ]);
    expect(db.prepare("SELECT COUNT(*) FROM properties").pluck().get()).toBe(2);
    expect(db.prepare("SELECT COUNT(*) FROM price_history").pluck().get()).toBe(3);
  });

  it("una reabierta se puede tomar y rechazar sin que salga de la cola", () => {
    const { id } = entrada("fuente:garcia");
    mover(id, "cargar", { avisos: [AVISO] });
    mover(id, "aceptar");
    for (const accion of ["reabrir", "tomar"] as const) mover(id, accion);
    mover(id, "cargar", { avisos: [AVISO] });
    mover(id, "rechazar");
    expect(entrada("fuente:garcia").estado).toBe("en_curso");
  });

  it("dos avisos sin link propio no se pisan", () => {
    const { id } = entrada("fuente:garcia");
    const sinLink = (url: string, direccion: string) => ({ ...AVISO, url, direccion });
    const web = "https://sinlinks.com.ar/casas";
    expect(() => mover(id, "cargar", { avisos: [sinLink(web, "Salta 100"), sinLink(web, "Jujuy 200")] })).toThrow(/mismo link/);
    mover(id, "cargar", {
      avisos: [sinLink(`${web}#a`, "Salta 100"), sinLink(`${web}#b`, "Jujuy 200"), sinLink("https://sinlinks.com.ar/", "Chaco 300")],
    });
    mover(id, "aceptar");
    expect(db.prepare("SELECT COUNT(*) FROM listings").pluck().get()).toBe(3);
  });

  it("rechaza datos mal cargados y pasos fuera de orden", () => {
    const { id } = entrada("fuente:garcia");
    expect(() => mover(id, "aceptar")).toThrow(/Pendiente/);
    expect(() => mover(id, "cargar", {})).toThrow(/vacío/);
    expect(() => mover(id, "cargar", { avisos: [{ ...AVISO, precio: 85_000 }] })).toThrow(/precio/);
    expect(() => mover(id, "cargar", { avisos: [{ ...AVISO, tipo: "Galpón" }] })).toThrow(/Galpón/);
    expect(() => mover(9999, "tomar")).toThrow(/No está/);
    expect(entrada("fuente:garcia").estado).toBe("pendiente");
  });

  it("lo resuelto vuelve solo si falla por otro motivo", () => {
    const { id } = entrada("fuente:garcia");
    mover(id, "cargar", { nota: "Cerró" });
    mover(id, "aceptar");
    actualizarCola(db);
    expect(entrada("fuente:garcia").estado).toBe("aceptada");
    upsertSource(db, { ...getSource(db, "garcia")!, nota: "Abrió una web nueva sin adaptador" });
    actualizarCola(db);
    expect(entrada("fuente:garcia")).toMatchObject({ estado: "pendiente", motivo: "Abrió una web nueva sin adaptador" });
  });

  it("completa la dirección de una casa y la próxima lectura no la borra", () => {
    const aviso = avisoDe("x.com.ar", 1, { direccion: null, descripcion: "Casa con patio" });
    const guardar = () => {
      new Almacen(db, "lopez", path.join(dir, "casas.json")).guardar(aviso, "ref", "2026-01-01T00:00:00.000Z");
      consolidar(db);
      recalculate(db);
      actualizarCola(db);
    };
    guardar();
    const casa = db.prepare("SELECT id FROM properties").pluck().get() as number;
    const { id } = entrada(`casa:${casa}:direccion`);
    mover(id, "cargar", { direccion: "Belgrano 1450", nota: "Está en la foto 3" });
    mover(id, "aceptar");
    guardar();
    expect(db.prepare("SELECT direccion_publicada d, nivel_revision n FROM properties").get()).toEqual({ d: "Belgrano 1450", n: "Cargado con ayuda" });
  });

  it("lo aceptado se recupera en una base nueva", () => {
    const { id } = entrada("fuente:garcia");
    mover(id, "cargar", { avisos: [AVISO] });
    mover(id, "aceptar");
    const otra = baseDePrueba();
    try {
      registrar(otra.db);
      for (let vez = 0; vez < 2; vez += 1) restaurarCola(otra.db, path.join(dir, "cola.json"), path.join(dir, "casas.json"));
      expect(otra.db.prepare("SELECT clave, precio FROM listings").all()).toEqual([{ clave: "instagram.com:p/abc", precio: 85_000 }]);
      expect(leerCola(otra.db)[0]).toMatchObject({ estado: "aceptada", quien: "ia" });
    } finally {
      otra.cerrar();
    }
    expect(JSON.parse(fs.readFileSync(path.join(dir, "cola.json"), "utf8"))).toHaveLength(1);
  });

  it("entiende la respuesta de un chat y el pedido trae el formato", () => {
    expect(leerRespuesta('Acá va:\n```json\n{"nota": "ok"}\n```')).toEqual({ nota: "ok" });
    expect(() => leerRespuesta("no encontré nada")).toThrow(/JSON/);
    expect(() => leerRespuesta('{"nota": }')).toThrow(/mal escrito/);
    expect(pedidoDeAyuda(entrada("fuente:garcia"))).toMatch(/garcia[\s\S]*precioUsd/);
  });
});
