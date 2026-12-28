import fs from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";
import {
  contarResultados,
  CRITERIO_CAMPOS,
  CRITERIO_KEY,
  CRITERIOS_EN_BLANCO,
  esCandidata,
  evaluar,
  otrosMotivos,
  TODOS_LOS_REQUISITOS,
  validarCriterios,
  type CampoNumerico,
  type Criterios,
  type DatosEvaluables,
  type Minimo,
  type Resultado,
} from "../domain/criteria.js";
import { claveDeRasgo, detectorDe, textoDelAviso } from "../domain/rasgos.js";
import { criteriosSchema } from "../domain/schema.js";
import { DATA_DIR } from "./client.js";
import { leerDescripciones } from "./descripciones.js";

/** Tus criterios. Se puede editar a mano: la app y `npm run criteria:recalc` lo leen al arrancar. */
export const CRITERIOS_JSON = path.join(DATA_DIR, "user", "criterios.json");

/** Los números van en su fila de siempre. El resto, junto, en esta. */
const PREFERENCIAS = "preferencias";
const preferenciasSchema = criteriosSchema.pick({ obligatorios: true, minimos: true, rasgos: true });

type CriterionRow = { key: string; value: string | null; value_number: number | null; valor_planilla: number | null };

export function loadCriteria(db: Database.Database): { actuales: Criterios; planilla: Criterios } {
  const rows = db.prepare("SELECT key, value, value_number, valor_planilla FROM criteria").all() as CriterionRow[];
  const byKey = new Map(rows.map((row) => [row.key, row]));
  const read = (column: "value_number" | "valor_planilla") =>
    Object.fromEntries(
      CRITERIO_CAMPOS.map((campo) => {
        const row = byKey.get(CRITERIO_KEY[campo]);
        // Sin precio máximo es una elección; sin otro número, falta cargarlo.
        if (!row || (row[column] === null && campo !== "precioMaximo")) {
          throw new Error(`Falta el criterio ${CRITERIO_KEY[campo]}. Corré npm run import:seed para cargarlo.`);
        }
        return [campo, row[column]];
      }),
    ) as Pick<Criterios, CampoNumerico>;
  const guardadas = byKey.get(PREFERENCIAS)?.value;
  // La planilla evalúa los cuatro requisitos, y una base anterior a esta opción también.
  const deLaPlanilla = { obligatorios: TODOS_LOS_REQUISITOS, minimos: {}, rasgos: [] };
  const conPlanilla = db.prepare("SELECT 1 FROM seed_documents LIMIT 1").get() !== undefined;
  return {
    actuales: { ...read("value_number"), ...(guardadas ? preferenciasSchema.parse(JSON.parse(guardadas)) : deLaPlanilla) },
    planilla: { ...read("valor_planilla"), ...(conPlanilla ? deLaPlanilla : { obligatorios: [], minimos: {}, rasgos: [] }) },
  };
}

export function saveCriteria(db: Database.Database, criterios: Criterios): void {
  const [error] = Object.values(validarCriterios(criterios));
  if (error) throw new Error(error);
  const update = db.prepare("UPDATE criteria SET value = ?, value_number = ? WHERE key = ?");
  db.transaction(() => {
    for (const campo of CRITERIO_CAMPOS) {
      update.run(criterios[campo] === null ? null : String(criterios[campo]), criterios[campo], CRITERIO_KEY[campo]);
    }
    const { obligatorios, minimos, rasgos } = criterios;
    db.prepare(
      `INSERT INTO criteria (key, label, value, grupo) VALUES (?, 'Requisitos, mínimos y características', ?, 'busqueda')
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    ).run(PREFERENCIAS, JSON.stringify({ obligatorios, minimos, rasgos }));
  })();
}

/** Carga los criterios que no descartan ninguna casa. Si ya hay alguno, no hace nada. */
export function ponerCriteriosEnBlanco(db: Database.Database): boolean {
  if (db.prepare("SELECT 1 FROM criteria LIMIT 1").get()) return false;
  const poner = db.prepare("INSERT INTO criteria (key, label, value_number, valor_planilla, grupo) VALUES (?, ?, ?, ?, 'busqueda')");
  for (const campo of CRITERIO_CAMPOS) {
    const valor = CRITERIOS_EN_BLANCO[campo];
    poner.run(CRITERIO_KEY[campo], CRITERIO_KEY[campo], valor, valor);
  }
  saveCriteria(db, CRITERIOS_EN_BLANCO);
  return true;
}

type InputRow = {
  id: number;
  precio_referencia: number | null;
  m2_libres: number | null;
  independiente: string | null;
  habitable: string | null;
  patio_aviso: string | null;
  ampliable_aviso: string | null;
  ambientes: number | null;
  dormitorios: number | null;
  banos: number | null;
  m2_cubiertos: number | null;
  m2_terreno: number | null;
  detalles: string | null;
  motivos_no_cumple: string | null;
  resultado_criterios: string | null;
  planilla_json: string | null;
  origen: string;
};

type LeidoRow = Pick<InputRow, "precio_referencia" | "m2_libres" | "independiente" | "habitable" | "patio_aviso" | "ampliable_aviso">;

export function toDatos(row: LeidoRow): DatosEvaluables {
  return {
    precio: row.precio_referencia,
    m2Libres: row.m2_libres,
    independiente: row.independiente,
    habitable: row.habitable,
    patioSegunAviso: row.patio_aviso,
    ampliableSegunAviso: row.ampliable_aviso,
  };
}

function minimosDe(row: InputRow): Record<Minimo, number | null> {
  const { ambientes, dormitorios, banos, m2_cubiertos: m2Cubiertos, m2_terreno: m2Terreno } = row;
  return { ambientes, dormitorios, banos, m2Cubiertos, m2Terreno };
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
              ampliable_aviso, ambientes, dormitorios, banos, m2_cubiertos, m2_terreno, detalles, motivos_no_cumple, resultado_criterios, planilla_json, origen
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
        candidata = @candidata, rasgos_json = @rasgos
    WHERE id = @id
  `);
  // Buscar en los textos cuesta: solo si hay algo que buscar.
  const detectores = actuales.rasgos.map((rasgo) => [claveDeRasgo(rasgo), detectorDe(rasgo)] as const);
  const textos = detectores.length > 0 ? leerDescripciones(db) : null;
  const cambios: Record<string, number> = {};
  const resultados: Resultado[] = [];
  db.transaction(() => {
    for (const row of rows) {
      const texto = textos ? textoDelAviso(row.detalles, textos.get(row.id)) : "";
      const rasgos = Object.fromEntries(detectores.map(([clave, detectar]) => [clave, detectar(texto)]));
      const evaluacion = evaluar({ ...toDatos(row), ...minimosDe(row), rasgos }, actuales);
      // La marca de candidata usa datos que solo tiene la planilla, como la zona preferida.
      const candidata =
        row.origen === "planilla" &&
        esCandidata(evaluacion.resultado, otrosMotivos(row.motivos_no_cumple));
      update.run({ ...evaluacion, candidata: candidata ? 1 : 0, rasgos: textos ? JSON.stringify(rasgos) : null, id: row.id });
      resultados.push(evaluacion.resultado);
      if (evaluacion.resultado !== row.resultado_criterios) {
        const clave = `${row.resultado_criterios ?? "Sin evaluar"} → ${evaluacion.resultado}`;
        cambios[clave] = (cambios[clave] ?? 0) + 1;
      }
    }
  })();
  return { casas: rows.length, cambios, conteo: contarResultados(resultados) };
}

export function backupCriteria(db: Database.Database, file = CRITERIOS_JSON): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(loadCriteria(db).actuales, null, 2)}\n`, "utf8");
}

/** Lo que el archivo no nombra queda como estaba. */
export function restoreCriteria(db: Database.Database, file = CRITERIOS_JSON): void {
  if (!fs.existsSync(file)) return;
  let editados;
  try {
    editados = criteriosSchema.partial().parse(JSON.parse(fs.readFileSync(file, "utf8")));
  } catch (error) {
    const [detalle] = (error as { issues?: { path: PropertyKey[]; message: string }[] }).issues ?? [];
    throw new Error(`No se entiende ${file}: ${detalle ? `${detalle.path.join(".")}, ${detalle.message}` : (error as Error).message}`);
  }
  saveCriteria(db, { ...loadCriteria(db).actuales, ...editados });
}

/**
 * Deja la base igual que `criterios.json`. Si el archivo no existe, lo crea: con lo que haya en la base,
 * o en blanco si es la primera vez. Devuelve si hubo que recalcular.
 */
export function sincronizarCriterios(db: Database.Database, file = CRITERIOS_JSON): boolean {
  ponerCriteriosEnBlanco(db);
  const antes = JSON.stringify(loadCriteria(db).actuales);
  const cambio = db.transaction(() => {
    restoreCriteria(db, file);
    const distinto = JSON.stringify(loadCriteria(db).actuales) !== antes;
    if (distinto) recalculate(db);
    return distinto;
  })();
  backupCriteria(db, file);
  return cambio;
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
