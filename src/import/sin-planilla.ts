import type Database from "better-sqlite3";
import { restoreCriteria } from "../db/criteria.js";
import { actualizarCola } from "../db/directorio.js";
import { restoreSources } from "../db/sources.js";
import { CRITERIO_CAMPOS, CRITERIO_KEY, type Criterios } from "../domain/criteria.js";

/** Con qué arranca quien no tiene planilla. Se cambian desde "Criterios". */
export const CRITERIOS_INICIALES: Criterios = {
  precioMaximo: 100_000,
  libresPatioConfirmado: 40,
  libresSinPatio: 15,
  libresAmpliacion: 80,
  gastosCompraPct: 0.085,
};

const NOMBRES: Record<keyof Criterios, string> = {
  precioMaximo: "Precio máximo (USD)",
  libresPatioConfirmado: "Metros libres para dar el patio por confirmado",
  libresSinPatio: "Metros libres por debajo de los cuales no hay patio",
  libresAmpliacion: "Metros libres para dar la ampliación por confirmada",
  gastosCompraPct: "Gastos de compra (% del precio)",
};

/** Prepara la base sin planilla: criterios y directorio de inmobiliarias. No toca lo que ya haya. */
export function empezarSinPlanilla(db: Database.Database): { fuentes: number } {
  const poner = db.prepare(
    `INSERT OR IGNORE INTO criteria (key, label, value, value_number, grupo, valor_planilla)
     VALUES (@key, @label, @value, @valor, 'busqueda', @valor)`,
  );
  db.transaction(() => {
    const nueva = db.prepare("SELECT COUNT(*) FROM criteria").pluck().get() === 0;
    for (const campo of CRITERIO_CAMPOS) {
      const valor = CRITERIOS_INICIALES[campo];
      poner.run({ key: CRITERIO_KEY[campo], label: NOMBRES[campo], value: String(valor), valor });
    }
    if (nueva) restoreCriteria(db);
    restoreSources(db);
    actualizarCola(db);
  })();
  return { fuentes: db.prepare("SELECT COUNT(*) FROM sources").pluck().get() as number };
}
