import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type Database from "better-sqlite3";
import { openDatabase } from "../src/db/client.js";
import { CRITERIO_KEY } from "../src/domain/criteria.js";
import { AVISO_VACIO, type Aviso } from "../src/scrape/tipos.js";

/** Base vacía con los criterios cargados, en una carpeta que se borra al terminar. */
export function baseDePrueba(): { db: Database.Database; dir: string; cerrar: () => void } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "casas-"));
  const db = openDatabase(path.join(dir, "a.sqlite"));
  for (const key of Object.values(CRITERIO_KEY)) {
    const valor = key === "precio_maximo_usd" ? 100_000 : key === "gastos_compra_pct" ? 0.085 : 30;
    db.prepare("INSERT INTO criteria (key, label, value_number, valor_planilla) VALUES (?, ?, ?, ?)").run(key, key, valor, valor);
  }
  return { db, dir, cerrar: () => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); } };
}

export function avisoDe(sitio: string, n: number, cambios: Partial<Aviso> = {}): Aviso {
  return {
    ...AVISO_VACIO, clave: `${sitio}:${n}`, idEnFuente: String(n), url: `https://${sitio}/propiedad/${n}`,
    tipo: "Casa", precio: 80_000 + n * 1000, moneda: "USD", direccion: `Calle ${sitio.split(".")[0]} ${n * 100 + 1}`, zona: "Lanús Oeste",
    partido: "Lanús", ambientes: 3, m2Cubiertos: 80, m2Terreno: 200, m2Libres: 120, inmobiliaria: sitio, ficha: true, ...cambios,
  };
}
