import fs from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";
import { z } from "zod";
import {
  ACCIONES_COLA,
  ESTADOS_COLA,
  type AccionCola,
  type EstadoCola,
  type ResultadoCasa,
  type ResultadoFuente,
} from "../domain/cola.js";
import { normalizeZone, slugify } from "../domain/normalize.js";
import { resultadoCasaSchema, resultadoFuenteSchema } from "../domain/schema.js";
import { claveDeUrl, claveLibre } from "../scrape/adaptadores/index.js";
import { Almacen, consolidar, NIVEL_CON_AYUDA } from "../scrape/guardar.js";
import { metrosLibres, tipoCanonico, ubicacion } from "../scrape/normalizar.js";
import { AVISO_VACIO, avisoSchema, type Aviso } from "../scrape/tipos.js";
import { DATA_DIR } from "./client.js";
import { recalculate } from "./criteria.js";
import { actualizarCola } from "./directorio.js";
import { agruparDuplicados } from "./duplicados.js";
import { getSource, upsertSource } from "./sources.js";

/** Lo aceptado o descartado a mano. Alcanza para rehacerlo en una base nueva. */
export const COLA_JSON = path.join(DATA_DIR, "user", "cola.json");

/** El pedido no se puede cumplir: se le muestra el motivo a quien lo hizo. */
export class ColaInvalida extends Error {}

type Fila = {
  id: number;
  clave: string;
  source_id: string | null;
  property_id: number | null;
  url: string | null;
  motivo: string;
  prioridad: number;
  estado: EstadoCola;
  resultado_propuesto: string | null;
  aceptado_por: string | null;
  updated_at: string | null;
};
type Guardada = Pick<Fila, "clave" | "source_id" | "property_id" | "url" | "motivo" | "prioridad" | "estado"> & {
  resultado: ResultadoFuente | ResultadoCasa | null;
  quien: string | null;
  fecha: string;
};

export type OpcionesCola = {
  quien?: string;
  /** Para las pruebas. */
  archivoCasas?: string;
  archivo?: string;
};

/** Todo lo que se puede hacer con una entrada. La usan el comando y la app. */
export function moverCola(
  db: Database.Database,
  id: number,
  accion: AccionCola,
  resultado?: unknown,
  opciones: OpcionesCola = {},
): void {
  const fila = db.prepare("SELECT * FROM ai_queue WHERE id = ?").get(id) as Fila | undefined;
  if (!fila) throw new ColaInvalida(`No está la entrada ${id} de la cola`);
  const desde: readonly EstadoCola[] = ACCIONES_COLA[accion];
  if (!desde.includes(fila.estado)) {
    throw new ColaInvalida(`No se puede ${accion} una entrada en estado "${ESTADOS_COLA[fila.estado]}"`);
  }
  const quien = opciones.quien ?? "usuario";
  const pasar = (estado: EstadoCola, propuesta: string | null = fila.resultado_propuesto) =>
    db
      .prepare("UPDATE ai_queue SET estado = ?, resultado_propuesto = ?, aceptado_por = ?, updated_at = ? WHERE id = ?")
      .run(estado, propuesta, estado === "aceptada" || estado === "descartada" ? quien : fila.aceptado_por, new Date().toISOString(), id);

  db.transaction(() => {
    if (accion === "tomar") pasar("en_curso");
    if (accion === "soltar" || accion === "reabrir") pasar("pendiente");
    if (accion === "cargar") pasar("propuesta", JSON.stringify(validar(db, fila, resultado)));
    if (accion === "rechazar") pasar("en_curso", null);
    if (accion === "descartar") pasar("descartada", null);
    if (accion === "aceptar") {
      aplicar(db, fila, JSON.parse(fila.resultado_propuesto!), quien, new Date().toISOString(), opciones.archivoCasas);
      consolidar(db);
      recalculate(db);
      agruparDuplicados(db);
      pasar("aceptada");
    }
    if (accion !== "reabrir") actualizarCola(db);
    if (accion === "aceptar") anotarMotivo(db, fila);
  })();
  if (accion === "aceptar" || accion === "descartar" || accion === "reabrir") guardarCola(db, opciones.archivo);
}

/** Lo resuelto vuelve a la cola solo si después falla por otro motivo. */
function anotarMotivo(db: Database.Database, fila: Fila): void {
  // Si al aplicarlo cambió el motivo, actualizarCola la acaba de reabrir con el nuevo: sigue resuelta.
  db.prepare("UPDATE ai_queue SET estado = 'aceptada', updated_at = ? WHERE id = ?").run(new Date().toISOString(), fila.id);
}

function validar(db: Database.Database, fila: Fila, resultado: unknown): ResultadoFuente | ResultadoCasa {
  const leido = (fila.property_id === null ? resultadoFuenteSchema : resultadoCasaSchema).safeParse(resultado);
  if (!leido.success) throw new ColaInvalida(`El resultado tiene errores:\n${z.prettifyError(leido.error)}`);
  if (fila.property_id === null) {
    const { avisos = [] } = leido.data as ResultadoFuente;
    const vistas = new Set<string>();
    for (const [i, aviso] of avisosDe(leido.data as ResultadoFuente, nombreDe(db, fila)).entries()) {
      const { url, tipo } = avisos[i];
      if (!aviso.tipo) throw new ColaInvalida(`"${tipo}" no es un tipo de vivienda del catálogo (${url})`);
      if (vistas.has(aviso.clave)) {
        throw new ColaInvalida(`Hay dos avisos con el mismo link: ${url}. Si no tienen uno propio, agregale # y la dirección a cada uno`);
      }
      vistas.add(aviso.clave);
      const valido = avisoSchema.safeParse(aviso);
      if (!valido.success) throw new ColaInvalida(`${url}\n${z.prettifyError(valido.error)}`);
    }
  }
  return leido.data;
}

function nombreDe(db: Database.Database, fila: Fila): string | null {
  return fila.source_id ? (getSource(db, fila.source_id)?.nombre ?? null) : null;
}

function avisosDe({ avisos = [] }: ResultadoFuente, inmobiliaria: string | null): Aviso[] {
  return avisos.map(({ precioUsd = null, tipo, zona = null, partido = null, ...datos }) => {
    const libre = claveLibre(datos.url);
    // La portada del sitio no identifica a ningún aviso: lo que lo distingue es la dirección.
    const clave = claveDeUrl(datos.url) ?? (libre.endsWith(":") ? `${libre}${slugify(datos.direccion ?? "sin-direccion")}` : libre);
    const [m2Terreno, m2Cubiertos] = [datos.m2Terreno ?? null, datos.m2Cubiertos ?? null];
    return {
      ...AVISO_VACIO,
      ...datos,
      clave,
      idEnFuente: clave.slice(clave.indexOf(":") + 1) || clave,
      tipo: tipoCanonico(tipo),
      ...ubicacion(normalizeZone(zona), partido),
      precio: precioUsd,
      moneda: precioUsd === null ? null : "USD",
      precioTexto: precioUsd === null ? null : `USD ${precioUsd}`,
      m2Libres: metrosLibres(m2Terreno, m2Cubiertos),
      inmobiliaria,
      ficha: Boolean(datos.descripcion),
    } as Aviso;
  });
}

function aplicar(
  db: Database.Database,
  fila: Pick<Fila, "clave" | "source_id" | "property_id">,
  resultado: ResultadoFuente | ResultadoCasa,
  quien: string,
  fecha: string,
  archivoCasas?: string,
): void {
  if (fila.property_id !== null) return completarCasa(db, fila.property_id, resultado as ResultadoCasa, quien);
  const fuente = fila.source_id ? getSource(db, fila.source_id) : null;
  if (!fuente) throw new ColaInvalida("La entrada no tiene una inmobiliaria registrada");
  const { nota, web, completo } = resultado as ResultadoFuente;
  upsertSource(db, { ...fuente, web: fuente.web ?? web ?? null, nota: nota ?? fuente.nota, diagnosticada_at: fuente.diagnosticada_at ?? (nota ? fecha : null) });

  const avisos = avisosDe(resultado as ResultadoFuente, fuente.nombre);
  if (avisos.length === 0) return;
  const almacen = new Almacen(db, fuente.id, archivoCasas, quien);
  for (const aviso of avisos) almacen.guardar(aviso, fila.clave, fecha);
  if (completo) {
    db.prepare(
      `UPDATE listings SET active = 0, scraped_at = @fecha WHERE scrape_source_id = @fuente AND cargado_por IS NOT NULL
         AND active = 1 AND clave NOT IN (SELECT value FROM json_each(@claves))`,
    ).run({ fecha, fuente: fuente.id, claves: JSON.stringify(avisos.map(({ clave }) => clave)) });
  }
}

/** La dirección va al aviso principal: de ahí sale la de la casa. En las de la planilla, a las dos. */
function completarCasa(db: Database.Database, casa: number, { direccion, zona }: ResultadoCasa, quien: string): void {
  const datos = { casa, direccion, zona: normalizeZone(zona ?? null), quien, nivel: NIVEL_CON_AYUDA };
  db.prepare(
    `UPDATE listings SET direccion_publicada = @direccion, zona = COALESCE(@zona, zona), cargado_por = @quien
     WHERE id = (SELECT id FROM listings WHERE property_id = @casa ORDER BY rol = 'principal' DESC, active DESC, id LIMIT 1)`,
  ).run(datos);
  db.prepare(
    `UPDATE properties SET direccion_publicada = @direccion, zona = COALESCE(@zona, zona), nivel_revision = @nivel
     WHERE id = @casa AND origen = 'planilla'`,
  ).run(datos);
}

export function guardarCola(db: Database.Database, archivo = COLA_JSON): void {
  const filas = db
    .prepare("SELECT * FROM ai_queue WHERE estado IN ('aceptada', 'descartada') ORDER BY clave")
    .all() as Fila[];
  const guardadas = filas.map(({ clave, source_id, property_id, url, motivo, prioridad, estado, ...fila }): Guardada => ({
    clave, source_id, property_id, url, motivo, prioridad, estado,
    resultado: fila.resultado_propuesto === null ? null : JSON.parse(fila.resultado_propuesto),
    quien: fila.aceptado_por,
    fecha: fila.updated_at ?? "",
  }));
  fs.mkdirSync(path.dirname(archivo), { recursive: true });
  const temporal = `${archivo}.tmp`;
  fs.writeFileSync(temporal, `${JSON.stringify(guardadas, null, 1)}\n`, "utf8");
  fs.renameSync(temporal, archivo);
}

/** Vuelve a aplicar lo aceptado después de importar la planilla, que pisa sus casas. */
export function restaurarCola(db: Database.Database, archivo = COLA_JSON, archivoCasas?: string): void {
  if (!fs.existsSync(archivo)) return;
  const casa = db.prepare("SELECT 1 FROM properties WHERE id = ?");
  const guardar = db.prepare(
    `INSERT INTO ai_queue (clave, source_id, property_id, url, motivo, prioridad, estado, resultado_propuesto, aceptado_por, created_at, updated_at)
     VALUES (@clave, @source_id, @property_id, @url, @motivo, @prioridad, @estado, @resultado, @quien, @fecha, @fecha)
     ON CONFLICT(clave) DO NOTHING`,
  );
  for (const fila of JSON.parse(fs.readFileSync(archivo, "utf8")) as Guardada[]) {
    // La casa o la fuente todavía no están en esta base.
    if (fila.property_id !== null ? !casa.get(fila.property_id) : !getSource(db, fila.source_id ?? "")) continue;
    guardar.run({ ...fila, resultado: fila.resultado && JSON.stringify(fila.resultado) });
    const yaLeidos = fila.property_id === null && db
      .prepare("SELECT 1 FROM listings WHERE scrape_source_id = ? AND cargado_por IS NOT NULL").get(fila.source_id);
    if (fila.estado === "aceptada" && fila.resultado && !yaLeidos) {
      aplicar(db, fila, fila.resultado, fila.quien ?? "usuario", fila.fecha, archivoCasas);
    }
  }
}
