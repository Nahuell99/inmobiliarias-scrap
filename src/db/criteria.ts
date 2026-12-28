import fs from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";
import {
  contarResultados,
  CRITERIO_CAMPOS,
  CRITERIO_KEY,
  esCandidata,
  evaluar,
  otrosMotivos,
  validarCriterios,
  type Criterios,
  type DatosEvaluables,
  type Resultado,
} from "../domain/criteria.js";
import { criteriosSchema } from "../domain/schema.js";
import { DATA_DIR } from "./client.js";

/** Copia de los criterios que cambiaste, para no perderlos al rehacer la base. */
export const CRITERIOS_JSON = path.join(DATA_DIR, "user", "criterios.json");

type CriterionRow = { key: string; value_number: number | null; valor_planilla: number | null };

export function loadCriteria(db: Database.Database): { actuales: Criterios; planilla: Criterios } {
  const rows = db
    .prepare("SELECT key, value_number, valor_planilla FROM criteria")
    .all() as CriterionRow[];
  const byKey = new Map(rows.map((row) => [row.key, row]));
  const read = (column: "value_number" | "valor_planilla") =>
    Object.fromEntries(
      CRITERIO_CAMPOS.map((campo) => {
        const value = byKey.get(CRITERIO_KEY[campo])?.[column];
        if (value === null || value === undefined) {
          throw new Error(
            `Falta el criterio ${CRITERIO_KEY[campo]}. Corré npm run import:seed para cargarlo.`,
          );
        }
        return [campo, value];
      }),
    ) as Criterios;
  return { actuales: read("value_number"), planilla: read("valor_planilla") };
}

export function saveCriteria(db: Database.Database, criterios: Criterios): void {
  const [error] = Object.values(validarCriterios(criterios));
  if (error) throw new Error(error);
  const update = db.prepare("UPDATE criteria SET value = ?, value_number = ? WHERE key = ?");
  db.transaction(() => {
    for (const campo of CRITERIO_CAMPOS) {
      update.run(String(criterios[campo]), criterios[campo], CRITERIO_KEY[campo]);
    }
  })();
}

type InputRow = {
  id: number;
  precio_referencia: number | null;
  m2_libres: number | null;
  independiente: string | null;
  habitable: string | null;
  patio_aviso: string | null;
  ampliable_aviso: string | null;
  motivos_no_cumple: string | null;
  resultado_criterios: string | null;
  planilla_json: string | null;
  origen: string;
};

export function toDatos(row: Omit<InputRow, "id" | "motivos_no_cumple" | "resultado_criterios" | "planilla_json" | "origen">): DatosEvaluables {
  return {
    precio: row.precio_referencia,
    m2Libres: row.m2_libres,
    independiente: row.independiente,
    habitable: row.habitable,
    patioSegunAviso: row.patio_aviso,
    ampliableSegunAviso: row.ampliable_aviso,
  };
}

export type RecalcSummary = {
  casas: number;
  /** Cuántas pasaron de un resultado a otro. La clave es "antes → después". */
  cambios: Record<string, number>;
  conteo: Record<Resultado, number>;
};

/** Vuelve a evaluar todas las casas con los criterios guardados. */
export function recalculate(db: Database.Database): RecalcSummary {
  const { actuales } = loadCriteria(db);
  const rows = db
    .prepare(
      `SELECT id, precio_referencia, m2_libres, independiente, habitable, patio_aviso,
              ampliable_aviso, motivos_no_cumple, resultado_criterios, planilla_json, origen
       FROM properties`,
    )
    .all() as InputRow[];
  // Las bases anteriores a la Fase 3 no distinguen lo leído de lo calculado.
  if (rows.some((row) => row.origen === "planilla" && row.planilla_json === null)) {
    throw new Error("Faltan datos para recalcular. Corré npm run import:seed una vez.");
  }

  const update = db.prepare(`
    UPDATE properties
    SET resultado_criterios = @resultado, requisitos_confirmados = @requisitosConfirmados,
        entra_en_presupuesto = @entraEnPresupuesto, patio = @patio, ampliable = @ampliable,
        candidata = @candidata
    WHERE id = @id
  `);
  const cambios: Record<string, number> = {};
  const resultados: Resultado[] = [];
  db.transaction(() => {
    for (const row of rows) {
      const evaluacion = evaluar(toDatos(row), actuales);
      // La marca de candidata usa datos que solo tiene la planilla, como la zona preferida.
      const candidata =
        row.origen === "planilla" &&
        esCandidata(evaluacion.resultado, otrosMotivos(row.motivos_no_cumple));
      update.run({ ...evaluacion, candidata: candidata ? 1 : 0, id: row.id });
      resultados.push(evaluacion.resultado);
      if (evaluacion.resultado !== row.resultado_criterios) {
        const clave = `${row.resultado_criterios ?? "Sin evaluar"} → ${evaluacion.resultado}`;
        cambios[clave] = (cambios[clave] ?? 0) + 1;
      }
    }
  })();
  return { casas: rows.length, cambios, conteo: contarResultados(resultados) };
}

/** Guarda solo lo que difiere de la planilla: el resto la sigue si ella cambia. */
export function backupCriteria(db: Database.Database, file = CRITERIOS_JSON): void {
  const { actuales, planilla } = loadCriteria(db);
  const editados = Object.fromEntries(
    CRITERIO_CAMPOS.filter((campo) => actuales[campo] !== planilla[campo]).map((campo) => [
      campo,
      actuales[campo],
    ]),
  );
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(editados, null, 2)}\n`, "utf8");
}

export function restoreCriteria(db: Database.Database, file = CRITERIOS_JSON): void {
  if (!fs.existsSync(file)) return;
  const editados = criteriosSchema.partial().parse(JSON.parse(fs.readFileSync(file, "utf8")));
  saveCriteria(db, { ...loadCriteria(db).actuales, ...editados });
}

export type Diferencia = { id: number; campo: string; planilla: unknown; motor: unknown };

/** Compara el motor con lo que calculó la planilla, usando los criterios de la planilla. */
export function compareWithPlanilla(db: Database.Database): Diferencia[] {
  const { planilla } = loadCriteria(db);
  const rows = db
    .prepare(
      `SELECT id, precio_referencia, m2_libres, independiente, habitable, patio_aviso,
              ampliable_aviso, planilla_json
       FROM properties WHERE planilla_json IS NOT NULL ORDER BY id`,
    )
    .all() as InputRow[];
  return rows.flatMap((row) => {
    // Se evalúa lo que decía la planilla, aunque después un aviso haya cambiado de precio.
    const { datos, ...original } = JSON.parse(row.planilla_json!) as Record<string, unknown> & {
      datos?: DatosEvaluables;
    };
    const motor = evaluar(datos ?? toDatos(row), planilla) as Record<string, unknown>;
    return Object.entries(original)
      .filter(([campo, valor]) => motor[campo] !== valor)
      .map(([campo, valor]) => ({ id: row.id, campo, planilla: valor, motor: motor[campo] }));
  });
}
