import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase } from "../src/db/client.js";
import { CRITERIO_KEY } from "../src/domain/criteria.js";
import { upsertSource } from "../src/db/sources.js";
import { tomarTurno } from "../src/db/turno.js";
import { Cliente, Limite, RespuestaInvalida } from "../src/scrape/cliente.js";
import { correr, type Opciones } from "../src/scrape/correr.js";
import { consolidar, PRIMER_ID } from "../src/scrape/guardar.js";
import { Raw } from "../src/scrape/raw.js";
import { AVISO_VACIO, type Adaptador, type Aviso } from "../src/scrape/tipos.js";

const FUENTE = { id: "prueba", nombre: "Prueba", web: "https://prueba.com.ar" };
const AHORA = "2026-01-01T00:00:00.000Z";
let dir: string;
let db: Database.Database;
/** Lo que "publica" la web: una página por elemento. */
let paginas: Aviso[][];
let responder: (url: string) => Response;
let pedidas: string[];

const casa = (n: number, cambios: Partial<Aviso> = {}): Aviso => ({
  ...AVISO_VACIO, clave: `prueba.com.ar:${n}`, idEnFuente: String(n), url: `https://prueba.com.ar/propiedad/${n}`,
  tipo: "Casa", precio: 80_000 + n * 1000, moneda: "USD", direccion: `Falsa ${n * 100 + 1}`, zona: "Lanús Oeste",
  partido: "Lanús", ambientes: 3, m2Cubiertos: 80, m2Terreno: 200, m2Libres: 120, inmobiliaria: "Prueba", ficha: true,
  ...cambios,
});

const adaptador: Adaptador = {
  id: "buscadorprop", nombre: "Prueba", pausaMs: 0, fichas: "ninguna", tiposRecorridos: null,
  detectar: () => 1, clave: () => null,
  async *listar(_fuente, cliente) {
    for (let n = 0; n < paginas.length; n += 1) {
      const { cuerpo, ref } = await cliente.get(`https://prueba.com.ar/lista/${n}`);
      yield { avisos: JSON.parse(cuerpo) as Aviso[], ref };
    }
    return { completa: true };
  },
  ficha: () => Promise.reject(new Error("no se usa")),
};

const scrape = (opciones: Opciones = {}) =>
  correr(db, FUENTE, adaptador, {
    raizRaw: path.join(dir, "raw"),
    archivoCasas: path.join(dir, "casas.json"),
    archivoDecisiones: path.join(dir, "decisiones.json"),
    dormir: async () => {},
    fetch: (async (url: string) => {
      pedidas.push(url);
      return url.endsWith("robots.txt") ? new Response("", { status: 404 }) : responder(url);
    }) as unknown as typeof fetch,
    ...opciones,
  });
const uno = <T>(sql: string, ...valores: unknown[]) => db.prepare(sql).get(...valores) as T;
const contar = (tabla: string) => db.prepare(`SELECT COUNT(*) FROM ${tabla}`).pluck().get() as number;
const publicada = (url: string) => new Response(JSON.stringify(paginas[Number(url.split("/").at(-1))]));

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "scrape-"));
  db = openDatabase(path.join(dir, "a.sqlite"));
  for (const key of Object.values(CRITERIO_KEY)) {
    const valor = key === "precio_maximo_usd" ? 100_000 : 30;
    db.prepare("INSERT INTO criteria (key, label, value_number, valor_planilla) VALUES (?, ?, ?, ?)").run(key, key, valor, valor);
  }
  upsertSource(db, { ...FUENTE, familia: "buscadorprop", modo: "codigo", estado: "pendiente", adapter_id: "buscadorprop", diagnosticada_at: AHORA, diagnostico: null });
  paginas = [[casa(1), casa(2)], [casa(3)]];
  responder = publicada;
  pedidas = [];
});
afterEach(() => {
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("corridas", () => {
  it("lo que dice la ficha no se pisa con la versión corta del listado", async () => {
    await scrape();
    paginas = [[casa(1, { ficha: false, precio: 70_000, direccion: "FALSA 101", banos: 2, m2Cubiertos: 79.98 }), casa(2)], [casa(3)]];
    await scrape();
    expect(uno("SELECT direccion_publicada, precio, banos, m2_cubiertos FROM listings WHERE clave = 'prueba.com.ar:1'")).toEqual({
      direccion_publicada: "Falsa 101", precio: 70_000, banos: 2, m2_cubiertos: 80,
    });
  });

  it("la segunda actualiza la fecha y no duplica", async () => {
    expect(await scrape()).toMatchObject({ estado: "completa", leidos: 3, nuevos: 3, errores: [] });
    db.exec("UPDATE listings SET last_seen_at = '2020-01-01', scraped_at = '2020-01-01'");
    expect(await scrape()).toMatchObject({ estado: "completa", leidos: 3, nuevos: 0, actualizados: 0, bajas: 0 });
    expect([contar("listings"), contar("properties"), contar("price_history")]).toEqual([3, 3, 3]);
    expect(uno<{ n: number }>("SELECT COUNT(*) n FROM listings WHERE last_seen_at > '2020-01-01'").n).toBe(3);
  });

  it("anota el cambio de precio", async () => {
    await scrape();
    paginas[0][0] = casa(1, { precio: 70_000 });
    expect(await scrape()).toMatchObject({ precios: 1, actualizados: 1 });
    expect(db.prepare("SELECT precio FROM price_history WHERE listing_id = 'prueba.com.ar:1' ORDER BY id").pluck().all()).toEqual([81_000, 70_000]);
    expect(uno("SELECT precio_referencia p FROM properties WHERE id = ?", PRIMER_ID)).toEqual({ p: 70_000 });
  });

  it("ante un bloqueo queda parcial, no insiste y después sigue desde donde estaba", async () => {
    responder = (url) => (url.endsWith("/1") ? new Response("", { status: 403 }) : publicada(url));
    const cortada = await scrape();
    expect(cortada).toMatchObject({ estado: "parcial", leidos: 2, bajas: 0 });
    expect(cortada.motivo).toMatch(/^Bloqueo:.*403/);
    expect(pedidas.filter((url) => url.endsWith("/1"))).toHaveLength(1);
    expect(uno<{ estado: string; errores: string }>("SELECT estado, errores FROM scrape_runs").errores).toMatch(/403/);

    await expect(scrape()).rejects.toThrow(/cortó el acceso/);

    db.exec("UPDATE scrape_runs SET finished_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 hours')");
    responder = publicada;
    pedidas = [];
    expect(await scrape()).toMatchObject({ estado: "completa", leidos: 3, nuevos: 1 });
    expect(pedidas.some((url) => url.endsWith("/0"))).toBe(false);
  });

  it("marca lo que dejó de publicarse, pero no si falta casi todo", async () => {
    paginas = [Array.from({ length: 30 }, (_, i) => casa(i + 1))];
    await scrape();
    paginas = [paginas[0].slice(1)];
    expect(await scrape()).toMatchObject({ estado: "completa", bajas: 1 });
    expect(uno("SELECT active FROM listings WHERE id = 'prueba.com.ar:1'")).toEqual({ active: 0 });
    paginas = [paginas[0].slice(0, 5)];
    expect(await scrape()).toMatchObject({ estado: "parcial", bajas: 0 });
    expect(uno<{ n: number }>("SELECT COUNT(*) n FROM listings WHERE active = 1").n).toBe(29);
  });

  it("saltea un aviso inválido sin perder los demás", async () => {
    paginas = [[casa(1, { lat: 900 }), casa(2)]];
    const resumen = await scrape();
    expect(resumen).toMatchObject({ estado: "completa", leidos: 1 });
    expect(resumen.errores[0]).toMatch(/lat/);
  });

  it("ubica la casa cuando las coordenadas llegan después", async () => {
    paginas = [[casa(1)]];
    await scrape();
    paginas = [[casa(1, { lat: -34.7, lng: -58.4 })]];
    await scrape();
    expect(uno("SELECT lat, precision_mapa p FROM properties")).toEqual({ lat: -34.7, p: "aviso" });
  });

  it("no arma casa para lo que no entra en el catálogo", async () => {
    paginas = [[casa(1, { partido: "Avellaneda" }), casa(2, { tipo: null }), casa(3, { operacion: "alquiler" })]];
    await scrape();
    expect([contar("listings"), contar("properties")]).toEqual([3, 0]);
  });
});

describe("reprocesar", () => {
  it("vuelve a leer las fichas guardadas sin tocar la web", async () => {
    let credito: Aviso["aptoCredito"] = null; // Lo que el lector sabía sacar de la ficha.
    const conFichas: Adaptador = {
      ...adaptador, fichas: "faltantes",
      async ficha(url, _fuente, cliente) {
        const { cuerpo, ref } = await cliente.get(url);
        return { aviso: { ...(JSON.parse(cuerpo) as Aviso), aptoCredito: credito }, ref };
      },
    };
    const opciones: Opciones = {
      raizRaw: path.join(dir, "raw"), archivoCasas: null, archivoDecisiones: path.join(dir, "decisiones.json"), dormir: async () => {},
      fetch: (async (url: string) => {
        pedidas.push(url);
        if (url.endsWith("robots.txt")) return new Response("", { status: 404 });
        return url.includes("/propiedad/") ? new Response(JSON.stringify(casa(1))) : publicada(url);
      }) as unknown as typeof fetch,
    };
    paginas = [[casa(1, { ficha: false })]];
    expect(await correr(db, FUENTE, conFichas, opciones)).toMatchObject({ fichas: 1 });
    credito = "Sí";
    pedidas = [];
    expect(await correr(db, FUENTE, conFichas, { ...opciones, reprocesar: true })).toMatchObject({ estado: "completa", fichas: 1, errores: [] });
    expect(pedidas).toEqual([]);
    expect(uno("SELECT apto_credito c FROM listings")).toEqual({ c: "Sí" });
  });
});

describe("casas de la planilla", () => {
  beforeEach(() => {
    db.exec(`
      INSERT INTO properties (id, market_id, partido, zona, tipo, direccion_publicada, precio_referencia, ambientes, m2_cubiertos, m2_terreno,
        shortlist, notas, precision_mapa, planilla_json, imported_at, updated_at)
      VALUES (5, 'lanus', 'Lanús', 'Lanús Oeste', 'Casa', 'Falsa 101', 81000, 3, 80, 200, 1, 'mi nota', 'desconocida', '{}', '${AHORA}', '${AHORA}');
      INSERT INTO listings (id, property_id, operacion, url_aviso, tipo, precio, zona, rol, raw_ref, first_seen_at, last_seen_at, active)
      VALUES ('seed-5', 5, 'venta', 'https://www.prueba.com.ar/propiedad/1', 'Casa', 81000, 'Lanús Oeste', 'principal', 'seed', '${AHORA}', '${AHORA}', 1);`);
  });

  it("actualiza su aviso sin duplicarlo ni tocar lo escrito a mano", async () => {
    paginas = [[casa(1, { precio: 75_000, zona: "Lanús Este", tipo: "Chalet", ambientes: 9 })]];
    expect(await scrape()).toMatchObject({ nuevos: 0, precios: 1 });
    expect(contar("properties")).toBe(1);
    expect(uno("SELECT notas, shortlist, zona, tipo, ambientes, precio_referencia p FROM properties")).toEqual({
      notas: "mi nota", shortlist: 1, zona: "Lanús Oeste", tipo: "Casa", ambientes: 3, p: 75_000,
    });
  });

  it("vincula el mismo inmueble de otra web y separa el que no coincide", async () => {
    paginas = [[casa(8, { direccion: "Falsa 101", precio: 82_000 }), casa(9, { direccion: "Falsa 101", precio: 200_000, m2Cubiertos: 300, m2Terreno: 600 })]];
    await scrape();
    expect(db.prepare("SELECT property_id FROM listings WHERE raw_ref <> 'seed' ORDER BY id").pluck().all()).toEqual([5, PRIMER_ID]);
    const antes = db.prepare("SELECT * FROM properties ORDER BY id").all();
    consolidar(db);
    expect(db.prepare("SELECT * FROM properties ORDER BY id").all()).toEqual(antes);
  });
});

describe("listado que no llega a mostrar todo", () => {
  const conRevision = (fichas: Record<number, Aviso | number>, opciones: Opciones = {}) =>
    correr(db, FUENTE, {
      ...adaptador, fichas: "faltantes", revisaConocidos: true,
      ficha: async (url) => {
        const ficha = fichas[Number(url.split("/").at(-1))];
        if (typeof ficha === "number") throw new RespuestaInvalida(ficha, url);
        return { aviso: ficha, ref: "ficha" };
      },
    }, { raizRaw: path.join(dir, "raw"), archivoCasas: null, archivoDecisiones: path.join(dir, "d.json"), dormir: async () => {}, fetch: (async (url: string) => responder(url)) as unknown as typeof fetch, desdeCero: true, ...opciones });

  it("abre los avisos conocidos que faltan: actualiza el precio o los da de baja", async () => {
    await scrape();
    paginas = [[casa(1)]];
    const resumen = await conRevision({ 2: casa(2, { precio: 70_000 }), 3: 404 });
    expect(resumen).toMatchObject({ fichas: 1, precios: 1, bajas: 1, errores: [] });
    expect(db.prepare("SELECT id, active FROM listings ORDER BY id").all()).toEqual([
      { id: "prueba.com.ar:1", active: 1 }, { id: "prueba.com.ar:2", active: 1 }, { id: "prueba.com.ar:3", active: 0 },
    ]);
  });

  it("si casi todas las fichas desaparecen de golpe, no da de baja ninguna", async () => {
    paginas = [Array.from({ length: 20 }, (_, i) => casa(i + 1))];
    await scrape();
    paginas = [[casa(1)]];
    const resumen = await conRevision(Object.fromEntries(Array.from({ length: 20 }, (_, i) => [i + 1, 404])));
    expect(resumen).toMatchObject({ estado: "parcial", motivo: expect.stringMatching(/revisá el adaptador/) });
    expect(uno<{ n: number }>("SELECT COUNT(*) n FROM listings WHERE active = 0").n).toBe(0);
  });
});

it("una casa nueva conserva su número al rehacer la base", async () => {
  await scrape();
  const id = uno<{ id: number }>("SELECT property_id id FROM listings WHERE id = 'prueba.com.ar:3'").id;
  db.exec("DELETE FROM listing_properties; DELETE FROM price_history; DELETE FROM listings; DELETE FROM properties; DELETE FROM scrape_runs;");
  paginas = [[casa(3)], [casa(2), casa(1)]];
  await scrape();
  expect(uno<{ id: number }>("SELECT property_id id FROM listings WHERE id = 'prueba.com.ar:3'").id).toBe(id);
});

describe("cliente", () => {
  const cliente = (respuestas: number[], extra = {}) => {
    const dormidas: number[] = [];
    const c = new Cliente({
      raw: new Raw("x", path.join(dir, "raw")), pausaMs: 1000, dormir: async (ms) => void dormidas.push(ms),
      fetch: (async (url: string) => new Response(url.endsWith("robots.txt") ? "User-agent: *\nDisallow: /no" : "ok", { status: url.endsWith("robots.txt") ? 200 : respuestas.shift() })) as unknown as typeof fetch,
      ...extra,
    });
    return { c, dormidas };
  };

  it("reintenta una falla del servidor esperando cada vez más", async () => {
    const { c, dormidas } = cliente([500, 500, 200]);
    expect((await c.get("https://a.com/x")).cuerpo).toBe("ok");
    expect(dormidas).toHaveLength(3);
    expect(dormidas[2]).toBeGreaterThan(dormidas[0] * 3);
  });

  it("respeta robots.txt y el tope de pedidos", async () => {
    const { c } = cliente([200, 200], { maxPedidos: 2 });
    await expect(c.get("https://a.com/no/1")).rejects.toThrow(/robots/);
    await c.get("https://a.com/1");
    await expect(c.get("https://a.com/2")).rejects.toThrow(Limite);
  });
});

it("un solo proceso usa la base a la vez", () => {
  const archivo = path.join(dir, "turno.lock");
  const soltar = tomarTurno("una", archivo);
  expect(() => tomarTurno("otra", archivo)).toThrow(/una \(pid/);
  soltar();
  fs.writeFileSync(archivo, JSON.stringify({ pid: 2 ** 30, tarea: "muerta" }));
  tomarTurno("otra", archivo)();
  expect(fs.existsSync(archivo)).toBe(false);
});
