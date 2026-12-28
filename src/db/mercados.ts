import type Database from "better-sqlite3";
import { MERCADOS, mercadoPorId, type Mercado } from "../domain/mercados.js";

/** Lleva a la base los mercados definidos en el código. No cambia si están activos. */
export function guardarMercados(db: Database.Database): void {
  const actuales = new Map(
    (db.prepare("SELECT id, nombre, partido, zonas_json zonas FROM markets").all() as Record<string, string>[]).map((fila) => [fila.id, fila]),
  );
  const guardar = db.prepare(
    `INSERT INTO markets (id, nombre, partido, zonas_json, activo) VALUES (@id, @nombre, @partido, @zonas, 1)
     ON CONFLICT(id) DO UPDATE SET nombre = excluded.nombre, partido = excluded.partido, zonas_json = excluded.zonas_json`,
  );
  for (const { id, nombre, partido, zonas } of MERCADOS) {
    const nuevo = { id, nombre, partido, zonas: JSON.stringify(Object.keys(zonas)) };
    const actual = actuales.get(id);
    // Abrir la base no escribe si no hace falta: puede haber un scrape en curso.
    if (actual?.nombre !== nombre || actual.partido !== partido || actual.zonas !== nuevo.zonas) guardar.run(nuevo);
  }
}

export function mercadosActivos(db: Database.Database): Mercado[] {
  const activos = new Set(db.prepare("SELECT id FROM markets WHERE activo = 1").pluck().all() as string[]);
  return MERCADOS.filter(({ id }) => activos.has(id));
}

/** El mercado pedido en un comando. Falla con la lista de los que hay. */
export function elegirMercado(id: string): Mercado {
  const mercado = mercadoPorId(id);
  if (!mercado) throw new Error(`No existe el mercado "${id}". Los que hay: ${MERCADOS.map((item) => item.id).join(", ")}`);
  return mercado;
}
