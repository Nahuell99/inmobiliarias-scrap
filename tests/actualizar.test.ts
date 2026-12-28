import path from "node:path";
import type Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { leerActualizaciones } from "../src/db/actualizaciones.js";
import { listSources, upsertSource, type SourceRow } from "../src/db/sources.js";
import { fuentesConProblemas } from "../src/domain/actualizacion.js";
import { mercadoPorId, MERCADOS } from "../src/domain/mercados.js";
import { actualizar } from "../src/scrape/actualizar.js";
import { correr, type Resumen } from "../src/scrape/correr.js";
import type { Adaptador, Aviso } from "../src/scrape/tipos.js";
import { avisoDe, baseDePrueba } from "./base.js";

const LANUS = mercadoPorId("lanus")!;
const LOMAS = mercadoPorId("lomas")!;
let db: Database.Database;
let dir: string;
let cerrar: () => void;
/** Lo que publica cada fuente. */
let publicado: Record<string, Aviso[]>;
let caidas: Record<string, number>;
let orden: string[];

const fuente = (id: string, adapter_id: string, cambios: Partial<SourceRow> = {}) => {
  upsertSource(db, {
    id, nombre: id, web: `https://${id}.com.ar`, familia: "propia", modo: "codigo", estado: "pendiente", adapter_id,
    diagnosticada_at: "2026-01-01T00:00:00.000Z", diagnostico: null, ...cambios,
  });
  db.prepare("UPDATE sources SET ultima_corrida = '2026-01-01' WHERE id = ?").run(id);
};

const leer = (elegida: SourceRow): Promise<Resumen> => {
  orden.push(elegida.id);
  const adaptador: Adaptador = {
    id: "xintel", nombre: "Prueba", pausaMs: 0, fichas: "ninguna", tiposRecorridos: null, detectar: () => 1, clave: () => null,
    async *listar(_fuente, cliente) {
      const { cuerpo, ref } = await cliente.get(`${elegida.web}/lista`);
      yield { avisos: JSON.parse(cuerpo) as Aviso[], ref };
      return { completa: true };
    },
    ficha: () => Promise.reject(new Error("no se usa")),
  };
  return correr(db, { ...elegida, web: elegida.web! }, adaptador, {
    raizRaw: path.join(dir, "raw"), archivoCasas: path.join(dir, "casas.json"), archivoDecisiones: path.join(dir, "decisiones.json"),
    dormir: async () => {},
    fetch: (async (url: string) => {
      if (url.endsWith("robots.txt")) return new Response("", { status: 404 });
      await new Promise((seguir) => setTimeout(seguir, 5));
      if ((caidas[elegida.id] ?? 0) > 0) {
        caidas[elegida.id] -= 1;
        return new Response("", { status: 503 });
      }
      return new Response(JSON.stringify(publicado[elegida.id] ?? []));
    }) as unknown as typeof fetch,
  });
};
const correrTodo = (mercados = [LANUS]) => actualizar(db, { mercados, sinMapa: true, leer });

beforeEach(() => {
  ({ db, dir, cerrar } = baseDePrueba());
  publicado = {};
  caidas = {};
  orden = [];
});
afterEach(() => cerrar());

describe("actualización", () => {
  it("va de portales a familias, webs propias y reintentos", async () => {
    fuente("propia", "brick");
    fuente("familia", "xintel");
    caidas.familia = 3;
    publicado.familia = [avisoDe("familia.com.ar", 1)];
    const resumen = await correrTodo();
    expect(orden).toEqual(["zonaprop", "familia", "propia", "familia"]);
    expect(resumen.fuentes.find(({ id }) => id === "familia")).toMatchObject({ etapa: "reintentos", estado: "completa", nuevos: 1 });
    expect(fuentesConProblemas(resumen)).toEqual([]);
  });

  it("dos sitios a la vez no repiten números de casa", async () => {
    for (const [id, adaptador] of [["uno", "xintel"], ["dos", "tokko"], ["tres", "mapaprop"]]) {
      fuente(id, adaptador);
      publicado[id] = Array.from({ length: 5 }, (_, n) => avisoDe(`${id}.com.ar`, n + 1));
    }
    const resumen = await correrTodo();
    expect(resumen.altas).toMatchObject({ total: 15, porPartido: { "Lanús": 15 } });
    expect(resumen.fuentes.every(({ estado }) => estado === "completa")).toBe(true);
    expect(db.prepare("SELECT COUNT(*) FROM properties p WHERE (SELECT COUNT(*) FROM listings WHERE property_id = p.id) = 1").pluck().get()).toBe(15);
  });

  it("resume altas, bajas y precios por casa, y queda guardado", async () => {
    fuente("uno", "xintel");
    publicado.uno = [1, 2, 3].map((n) => avisoDe("uno.com.ar", n));
    await correrTodo();
    publicado.uno = [avisoDe("uno.com.ar", 1, { precio: 70_000 }), avisoDe("uno.com.ar", 2), avisoDe("uno.com.ar", 4)];
    const resumen = await correrTodo();
    expect(resumen).toMatchObject({ altas: { total: 1 }, bajas: { total: 1 }, precios: { total: 1, bajaron: 1 }, volvieron: 0 });
    expect(resumen.precios.lista[0]).toMatchObject({ antes: 81_000, precio: 70_000 });
    publicado.uno.push(avisoDe("uno.com.ar", 3));
    expect(await correrTodo()).toMatchObject({ altas: { total: 0 }, bajas: { total: 0 }, volvieron: 1 });
    const { actualizaciones } = leerActualizaciones(db);
    expect(actualizaciones).toHaveLength(3);
    expect(actualizaciones[1].resumen).toEqual(resumen);
  });

  it("una fuente bloqueada no frena a las demás ni se reintenta", async () => {
    fuente("una", "xintel");
    fuente("otra", "xintel");
    publicado.otra = [avisoDe("otra.com.ar", 1)];
    const resumen = await actualizar(db, {
      mercados: [LANUS], sinMapa: true,
      leer: (elegida) => (elegida.id === "una" ? Promise.reject(new Error("una cortó el acceso hace 5 minutos")) : leer(elegida)),
    });
    expect(resumen.altas.total).toBe(1);
    expect(fuentesConProblemas(resumen)).toMatchObject([{ id: "una", estado: "salteada" }]);
  });

  it("cada mercado lee sus fuentes y no da de baja lo del otro", async () => {
    fuente("local", "xintel", { market_id: "lomas" });
    publicado.zonaprop = [avisoDe("zonaprop", 1)];
    publicado["zonaprop-lomas"] = [avisoDe("zonaprop", 2, { zona: "Banfield", partido: "Lomas de Zamora" })];
    // Una inmobiliaria de Lomas también publica casas de Lanús.
    publicado.local = [avisoDe("local.com.ar", 3), avisoDe("local.com.ar", 4, { zona: "Temperley", partido: "Lomas de Zamora" })];
    await correrTodo([LANUS]);
    orden = [];
    const resumen = await correrTodo([LOMAS]);
    expect(orden).toEqual(["zonaprop-lomas", "local"]);
    expect(resumen).toMatchObject({ altas: { porPartido: { "Lanús": 1, "Lomas de Zamora": 2 } }, bajas: { total: 0 } });
    expect(db.prepare("SELECT market_id, partido, COUNT(*) n FROM properties GROUP BY 1, 2 ORDER BY 1").all()).toEqual([
      { market_id: "lanus", partido: "Lanús", n: 2 },
      { market_id: "lomas", partido: "Lomas de Zamora", n: 2 },
    ]);
  });

  it("no lee por su cuenta una fuente que nunca se corrió", async () => {
    fuente("nueva", "xintel");
    db.exec("UPDATE sources SET ultima_corrida = NULL");
    await correrTodo();
    expect(orden).toEqual(["zonaprop"]);
    await actualizar(db, { mercados: MERCADOS, todas: true, sinMapa: true, leer });
    expect(orden).toContain("nueva");
    expect(listSources(db).map(({ id }) => id)).toContain("zonaprop-lomas");
    orden.length = 0;
    db.exec("UPDATE sources SET ultima_corrida = CASE WHEN id = 'nueva' THEN NULL ELSE '2026-01-01' END");
    await actualizar(db, { mercados: MERCADOS, nuevas: true, sinMapa: true, leer });
    expect(orden).toEqual(["nueva"]);
  });
});
