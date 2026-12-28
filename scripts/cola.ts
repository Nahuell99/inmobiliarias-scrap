import fs from "node:fs";
import { parseArgs } from "node:util";
import { openDatabase } from "../src/db/client.js";
import { ColaInvalida, moverCola } from "../src/db/cola.js";
import { leerCola, leerDirectorio } from "../src/db/directorio.js";
import { saveSources } from "../src/db/sources.js";
import { tomarTurno } from "../src/db/turno.js";
import { ACCIONES_COLA, ESTADOS_COLA, leerRespuesta, pedidoDeAyuda, type AccionCola } from "../src/domain/cola.js";
import { SITUACIONES, type PendienteIA, type Situacion } from "../src/domain/directorio.js";
import { exportCatalog } from "../src/export/catalog.js";

/** Sin opciones muestra la cola. Con una acción y un número, mueve esa entrada. */
const acciones = Object.keys(ACCIONES_COLA) as AccionCola[];
const { values } = parseArgs({
  options: {
    ...(Object.fromEntries(acciones.map((accion) => [accion, { type: "string" }])) as Record<AccionCola, { type: "string" }>),
    archivo: { type: "string" },
    quien: { type: "string" },
  },
});

const accion = acciones.find((nombre) => values[nombre] !== undefined);
const db = openDatabase();
try {
  if (accion) mover(accion, Number(values[accion]));
  else listar();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  db.close();
}

function mover(accion: AccionCola, id: number): void {
  if (accion === "cargar" && !values.archivo) throw new ColaInvalida("Falta --archivo con la respuesta en JSON");
  tomarTurno("cola");
  const resultado = values.archivo ? leerRespuesta(fs.readFileSync(values.archivo, "utf8")) : undefined;
  moverCola(db, id, accion, resultado, { quien: values.quien });
  const entrada = leerCola(db).find((fila) => fila.id === id);
  if (!entrada) return console.log("Listo. La entrada ya no hace falta y salió de la cola");
  console.log(`${nombre(entrada)}: ${ESTADOS_COLA[entrada.estado]}`);
  if (accion === "tomar") console.log(`\n${pedidoDeAyuda(entrada)}\n\nCon la respuesta: npm run cola -- --cargar ${id} --archivo respuesta.json`);
  if (accion === "cargar") {
    console.log(JSON.stringify(entrada.resultado, null, 2));
    console.log(`\nNada cambió todavía. Para guardarlo: npm run cola -- --aceptar ${id}. Para descartarlo: --rechazar ${id}`);
  }
  if (accion === "aceptar") {
    saveSources(db);
    exportCatalog(db);
  }
}

function listar(): void {
  const conteo = new Map<Situacion, number>();
  const fuentes = leerDirectorio(db);
  for (const { situacion } of fuentes) conteo.set(situacion, (conteo.get(situacion) ?? 0) + 1);
  console.log(`Directorio: ${fuentes.length} fuentes`);
  for (const [situacion, cantidad] of conteo) console.log(`  ${SITUACIONES[situacion]}: ${cantidad}`);
  const abiertas = leerCola(db).filter(({ estado }) => estado !== "aceptada" && estado !== "descartada");
  console.log(`\nEn la cola: ${abiertas.length}`);
  for (const entrada of abiertas) {
    const estado = entrada.estado === "pendiente" ? "" : ` (${ESTADOS_COLA[entrada.estado]})`;
    console.log(`  ${String(entrada.id).padStart(4)}  [${entrada.prioridad}] ${nombre(entrada)}${estado}: ${entrada.motivo}${entrada.url ? `\n        ${entrada.url}` : ""}`);
  }
  console.log("\nPara resolver una: npm run cola -- --tomar <número>");
}

function nombre({ casaId, fuente }: PendienteIA): string {
  return casaId ? `Casa ${casaId}` : (fuente ?? "Sin fuente");
}
