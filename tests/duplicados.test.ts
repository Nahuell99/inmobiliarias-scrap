import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase } from "../src/db/client.js";
import { actualizarCola, leerCola, leerDirectorio } from "../src/db/directorio.js";
import { agruparDuplicados, decidirPar, guardarDecisiones, paresDudosos, paresResueltos, restaurarDecisiones } from "../src/db/duplicados.js";
import { upsertSource } from "../src/db/sources.js";
import { agrupar, comparar, fichaDe, principalDe, type Comparable, type Par } from "../src/domain/duplicados.js";

const BASE: Comparable = { direccion: "Falsa 123", zona: "Lanús Oeste", tipo: "Casa", precio: 100_000, ambientes: 4, m2Cubiertos: 100, m2Terreno: 250, lat: null, lng: null };
const veredicto = (a: Partial<Comparable>, b: Partial<Comparable>) =>
  comparar(fichaDe({ ...BASE, ...a })!, fichaDe({ ...BASE, ...b })!)?.veredicto ?? null;

describe("comparación de casas", () => {
  it.each([
    ["el mismo aviso con otro precio parecido", {}, { precio: 103_000 }, "misma"],
    ["la misma casa que bajó de precio", {}, { precio: 88_000 }, "misma"],
    ["la calle con y sin título", { direccion: "Av. Falsa 123" }, {}, "misma"],
    ["mismo precio y dirección, sin nada más que lo confirme", { m2Cubiertos: null, m2Terreno: null }, { ambientes: 3 }, "dudosa"],
    ["otro terreno en la misma puerta", {}, { m2Terreno: 500, m2Cubiertos: 100 }, "dudosa"],
    ["todo distinto en la misma puerta", {}, { precio: 200_000, m2Cubiertos: 300, m2Terreno: 600 }, null],
    ["otra altura", {}, { direccion: "Falsa 125" }, null],
    ["otra zona", {}, { zona: "Gerli" }, null],
    ["la misma cuadra con todo igual", { direccion: "Falsa al 100" }, {}, "misma"],
    ["la misma cuadra con todo igual, pero son PH", { direccion: "Falsa al 100", tipo: "PH" }, { tipo: "PH" }, "dudosa"],
    ["la misma cuadra con medidas parecidas", { direccion: "Falsa al 100" }, { m2Cubiertos: 107 }, "dudosa"],
    ["la misma cuadra y solo el precio", { direccion: "Falsa al 100" }, { m2Cubiertos: 160, m2Terreno: 170 }, null],
  ] as [string, Partial<Comparable>, Partial<Comparable>, string | null][])("%s", (_, a, b, esperado) => {
    expect(veredicto(a, b)).toBe(esperado);
    expect(veredicto(b, a)).toBe(esperado);
  });

  it("en un PH la puerta es de todos: pide más y mira la unidad", () => {
    const ph = { tipo: "PH", m2Terreno: null };
    expect(veredicto(ph, { ...ph, precio: 101_000 })).toBe("misma");
    expect(veredicto(ph, { ...ph, precio: 92_000 })).toBe("dudosa");
    expect(veredicto({ ...ph, direccion: "Falsa 123 depto 1" }, { ...ph, direccion: "Falsa 123 depto 2" })).toBe("dudosa");
  });
});

describe("grupos", () => {
  const par = (a: number, b: number, estado: Par["estado"], puntaje = 50): Par => ({ a, b, estado, puntaje });
  it("junta en cadena, pero nunca lo que alguien separó", () => {
    expect(agrupar([par(1, 2, "automatica"), par(2, 3, "confirmada"), par(7, 8, "dudosa")]).grupos).toEqual([[1, 2, 3]]);
    const { grupos, conflictos } = agrupar([par(1, 2, "automatica", 90), par(2, 3, "automatica", 40), par(1, 3, "rechazada")]);
    expect(grupos).toEqual([[1, 2]]);
    expect(conflictos).toEqual([par(2, 3, "automatica", 40)]);
  });

  it("la representa la que elegiste; si no, la que sigue publicada", () => {
    const casa = (id: number, cambios = {}) => ({ id, shortlist: false, favorita: false, descartada: false, notas: null, publicada: null, resultado: "No cumple", precio: 1, ...cambios });
    expect(principalDe([casa(1), casa(2, { shortlist: true })]).id).toBe(2);
    expect(principalDe([casa(1, { publicada: false, resultado: "Falta verificar" }), casa(2)]).id).toBe(2);
    expect(principalDe([casa(1), casa(2, { resultado: "Falta verificar" })]).id).toBe(2);
    expect(principalDe([casa(2), casa(1)]).id).toBe(1);
  });
});

describe("en la base", () => {
  const AHORA = "2026-01-01T00:00:00.000Z";
  let dir: string;
  let db: Database.Database;
  const casa = (id: number, cambios: Partial<Comparable> & { posibles?: string; fuente?: string; notas?: string } = {}) => {
    const c = { ...BASE, ...cambios };
    db.prepare(
      `INSERT INTO properties (id, market_id, partido, direccion_publicada, zona, tipo, precio_referencia, ambientes, m2_cubiertos, m2_terreno, extras_json, notas, resultado_criterios, imported_at, updated_at)
       VALUES (?, 'lanus', 'Lanús', ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Falta verificar', ?, ?)`,
    ).run(id, c.direccion, c.zona, c.tipo, c.precio, c.ambientes, c.m2Cubiertos, c.m2Terreno, JSON.stringify({ "Posibles coincidencias a revisar": c.posibles ?? null }), c.notas ?? null, AHORA, AHORA);
    db.prepare(
      `INSERT INTO listings (id, property_id, source_id, operacion, url_aviso, rol, first_seen_at, last_seen_at, active) VALUES (?, ?, ?, 'venta', ?, 'principal', ?, ?, 1)`,
    ).run(`l${id}`, id, c.fuente ?? `f${id}`, `https://x.com/${id}`, AHORA, AHORA);
  };
  const grupos = () => db.prepare("SELECT id, duplicate_group_id g FROM properties WHERE duplicate_group_id IS NOT NULL ORDER BY id").all();
  const paresDe = () => {
    agruparDuplicados(db);
    return db.prepare("SELECT a || '-' || b || ' ' || estado FROM duplicate_pairs ORDER BY a, b").pluck().all();
  };
  const fuente = (id: string, cambios = {}) =>
    upsertSource(db, { id, nombre: id, web: `https://${id}.com.ar`, familia: "propia", modo: "hibrido", estado: "pendiente", adapter_id: null, diagnosticada_at: null, diagnostico: null, ...cambios });

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "duplicados-"));
    db = openDatabase(path.join(dir, "a.sqlite"));
    for (const id of ["f1", "f2", "f3", "f4"]) fuente(id);
  });
  afterEach(() => {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("une lo seguro y deja lo dudoso para revisar, sin tocar las casas", () => {
    casa(1, { notas: "mi nota" });
    casa(2, { precio: 101_000 });
    casa(3, { direccion: "Otra 500", posibles: "IDs: 4" });
    casa(4, { direccion: "Otra al 500", precio: 104_000, m2Terreno: 400 });
    expect(agruparDuplicados(db)).toEqual({ grupos: 1, dudosas: 1 });
    expect(grupos()).toEqual([{ id: 1, g: "grupo-1" }, { id: 2, g: "grupo-1" }]);
    expect(paresDudosos(db)).toMatchObject([{ a: 3, b: 4, enContra: ["Terreno distinto"] }]);
    expect(db.prepare("SELECT notas FROM properties WHERE id = 1").pluck().get()).toBe("mi nota");
    expect(agruparDuplicados(db)).toEqual({ grupos: 1, dudosas: 1 });
  });

  it("no une sola dos avisos de la misma inmobiliaria: pueden ser dos unidades", () => {
    casa(1, { fuente: "f1" });
    casa(2, { fuente: "f1" });
    expect(agruparDuplicados(db)).toEqual({ grupos: 0, dudosas: 1 });
  });

  it("el texto del aviso desempata lo dudoso", () => {
    const TEXTO = "Excelente casa de cuatro ambientes sobre lote propio con jardin al frente y fondo libre a dos cuadras de la avenida ideal para familia";
    const decir = (id: number, texto: string) => db.prepare("UPDATE listings SET descripcion = ? WHERE property_id = ?").run(texto, id);
    casa(1, { direccion: "Falsa al 100", tipo: "PH" });
    casa(2, { direccion: "Falsa al 100", tipo: "PH" });
    casa(3, { direccion: "Otra 500", fuente: "f1" });
    casa(4, { direccion: "Otra 500", fuente: "f1", tipo: "PH" });
    casa(5, { direccion: "Lejos 900", precio: 50_000, m2Cubiertos: null, m2Terreno: null, posibles: "IDs: 1", fuente: "f2" });
    expect(paresDe()).toEqual(["1-2 dudosa", "1-5 dudosa", "3-4 dudosa"]);
    for (const id of [1, 2, 3, 4]) decir(id, TEXTO);
    decir(5, "Amplio local comercial en esquina con vidriera a la calle y dos oficinas en planta alta con entrada independiente y baño completo reciclado");
    // 1 y 2 son la misma. 3 y 4 las publica la misma inmobiliaria y una es PH: pueden ser dos unidades.
    expect(paresDe()).toEqual(["1-2 automatica", "3-4 dudosa"]);
    db.prepare("UPDATE properties SET precio_referencia = 60000 WHERE id = 2").run();
    expect(paresDe()).toEqual(["3-4 dudosa"]);
  });

  it("respeta la decisión, la recupera al rehacer la base y se puede deshacer", () => {
    const archivo = path.join(dir, "user", "duplicados.json");
    casa(1);
    casa(2);
    agruparDuplicados(db);
    decidirPar(db, 2, 1, "distinta");
    expect(grupos()).toEqual([]);
    expect(paresDudosos(db)).toEqual([]);
    guardarDecisiones(db, archivo);

    db.exec("DELETE FROM duplicate_pairs");
    restaurarDecisiones(db, archivo);
    agruparDuplicados(db);
    expect(grupos()).toEqual([]);
    expect(paresResueltos(db)).toEqual([{ a: 1, b: 2, decision: "distinta" }]);

    decidirPar(db, 1, 2, null);
    expect(grupos()).toHaveLength(2);
    expect(() => decidirPar(db, 1, 99, "misma")).toThrow(/No están/);
  });

  it("rechaza una decisión que contradice otra y no la deja a medias", () => {
    casa(1);
    casa(2);
    casa(3, { direccion: "Otra 500" });
    agruparDuplicados(db);
    decidirPar(db, 1, 3, "distinta");
    decidirPar(db, 1, 2, "misma");
    expect(() => decidirPar(db, 2, 3, "misma")).toThrow(/contradice/);
    expect(paresResueltos(db)).toEqual([{ a: 1, b: 2, decision: "misma" }, { a: 1, b: 3, decision: "distinta" }]);

    // Contra una unión automática gana la decisión, y la automática pasa a revisión.
    decidirPar(db, 1, 2, null);
    decidirPar(db, 2, 3, "misma");
    expect(grupos()).toEqual([{ id: 2, g: "grupo-2" }, { id: 3, g: "grupo-2" }]);
    expect(paresDudosos(db)).toMatchObject([{ a: 1, b: 2, enContra: ["Se contradice con otra decisión tuya"] }]);
  });

  it("toda inmobiliaria tiene una situación y un motivo, y la cola sigue al directorio", () => {
    db.exec("DELETE FROM sources");
    fuente("zonaprop", { familia: "zonaprop", adapter_id: "zonaprop" });
    fuente("en-portal", { familia: "zonaprop" });
    fuente("lista", { adapter_id: "tokko" });
    fuente("rara", { diagnostico: "No es de una familia conocida" });
    fuente("anotada", { nota: "El catálogo sale de una API" });
    fuente("cerrada", { diagnostico: "x: acceso rechazado (403)" });
    fuente("nada", { web: null, familia: "desconocida", modo: "manual" });
    fuente("corrida", { adapter_id: "tokko" });
    db.prepare("UPDATE sources SET ultima_corrida = ?, estado = 'parcial', ultimo_error = 'Muestra 12' WHERE id = 'corrida'").run(AHORA);
    const directorio = leerDirectorio(db);
    expect(Object.fromEntries(directorio.map(({ id, situacion }) => [id, situacion]))).toEqual({
      zonaprop: "sin_leer", "en-portal": "por_portal", lista: "sin_leer", rara: "en_cola", anotada: "en_cola", cerrada: "sin_acceso", nada: "sin_catalogo", corrida: "parcial",
    });
    expect(directorio.every(({ motivo }) => motivo.length > 0)).toBe(true);
    expect(directorio.find(({ id }) => id === "corrida")?.motivo).toBe("Muestra 12");

    casa(1, { direccion: "Dirección no informada", fuente: "lista" });
    actualizarCola(db);
    expect(leerCola(db).map(({ fuenteId, casaId, prioridad }) => [fuenteId, casaId, prioridad])).toEqual([
      ["anotada", null, 2], ["cerrada", null, 2], ["lista", 1, 2], ["rara", null, 2], ["nada", null, 3],
    ]);
    // Lo que ya resolvió una persona queda; lo que consiguió adaptador sale solo.
    db.exec("UPDATE ai_queue SET estado = 'resuelta' WHERE source_id = 'rara'");
    fuente("rara", { adapter_id: "tokko" });
    fuente("anotada", { adapter_id: "tokko", nota: null });
    actualizarCola(db);
    expect(leerCola(db).map(({ fuenteId, estado }) => `${fuenteId}:${estado}`).sort()).toEqual(["cerrada:pendiente", "lista:pendiente", "nada:pendiente", "rara:resuelta"]);
  });
});
