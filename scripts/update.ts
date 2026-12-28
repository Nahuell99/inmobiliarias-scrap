import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { DATA_DIR, openDatabase } from "../src/db/client.js";
import { elegirMercado, mercadosActivos } from "../src/db/mercados.js";
import { saveSources } from "../src/db/sources.js";
import { tomarTurno } from "../src/db/turno.js";
import { fuentesConProblemas, type CasaDelResumen, type ResumenActualizacion } from "../src/domain/actualizacion.js";
import { exportCatalog } from "../src/export/catalog.js";
import { actualizar } from "../src/scrape/actualizar.js";

const { values } = parseArgs({
  options: { market: { type: "string" }, todas: { type: "boolean" }, nuevas: { type: "boolean" }, "sin-mapa": { type: "boolean" } },
});

const interrupcion = new AbortController();
process.once("SIGINT", () => {
  console.log("\nCortando. Lo leído queda guardado y la próxima actualización sigue desde acá.");
  interrupcion.abort();
});

try {
  tomarTurno("actualización");
} catch (error) {
  console.error((error as Error).message);
  process.exit(1);
}
const db = openDatabase();
try {
  const mercados = values.market === undefined ? mercadosActivos(db) : [elegirMercado(values.market)];
  // Una copia de cómo estaba, por si una web rara ensucia los datos.
  const respaldos = path.join(DATA_DIR, "backups");
  fs.mkdirSync(respaldos, { recursive: true });
  await db.backup(path.join(respaldos, "antes-de-actualizar.sqlite"));
  const resumen = await actualizar(db, {
    mercados,
    todas: values.todas,
    nuevas: values.nuevas,
    sinMapa: values["sin-mapa"],
    signal: interrupcion.signal,
    avisar: (mensaje) => console.log(`${new Date().toLocaleTimeString("es-AR")}  ${mensaje}`),
  });
  saveSources(db);
  exportCatalog(db);
  mostrar(resumen);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  db.close();
}

function mostrar(resumen: ResumenActualizacion): void {
  const { altas, precios, bajas, volvieron, cola, repetidas, mapa, fuentes } = resumen;
  const minutos = Math.round((Date.parse(resumen.fin) - Date.parse(resumen.inicio)) / 60_000);
  const linea = (casa: CasaDelResumen, precio = casa.precio ? `USD ${casa.precio.toLocaleString("es-AR")}` : "sin precio") =>
    console.log(`    ${casa.marcada ? "★ " : ""}${casa.direccion ?? "Sin dirección"} (${casa.zona ?? "sin zona"}), ${precio}. Ficha ${casa.id}`);
  const partidos = Object.entries(altas.porPartido).map(([partido, cantidad]) => `${partido} ${cantidad}`).join(", ");

  console.log(`\nActualización de ${resumen.mercados.join(" y ")}${resumen.interrumpida ? ", cortada a mano" : ""} (${minutos} min)`);
  console.log(`  Altas: ${altas.total}${partidos ? ` (${partidos})` : ""}. Cumplen o falta verificar: ${altas.prometedoras}`);
  for (const casa of altas.lista.slice(0, 8)) linea(casa);
  console.log(`  Cambios de precio: ${precios.total}, ${precios.bajaron} bajaron`);
  for (const casa of precios.lista.slice(0, 8)) {
    linea(casa, `de USD ${casa.antes.toLocaleString("es-AR")} a USD ${casa.precio!.toLocaleString("es-AR")}`);
  }
  console.log(`  Ya no publicadas: ${bajas.total}${volvieron > 0 ? `. Volvieron a publicarse: ${volvieron}` : ""}`);
  for (const casa of bajas.lista.slice(0, 5)) linea(casa);
  const problemas = fuentesConProblemas(resumen);
  console.log(`  Fuentes: ${fuentes.length - problemas.length} de ${fuentes.length} leídas, ${problemas.length} con problemas`);
  for (const { nombre, motivo } of problemas) console.log(`    ${nombre}: ${motivo ?? "sin detalle"}`);
  console.log(`  Repetidas para revisar: ${repetidas.total}, ${repetidas.nuevas} nuevas`);
  console.log(`  Cola para resolver con ayuda: ${cola.total}, ${cola.nuevas} nuevas`);
  if (mapa) console.log(`  Mapa: ${mapa.ubicadas} por dirección, ${mapa.porZona} por zona, ${mapa.sinUbicar} sin ubicar`);
  console.log("  Está todo en la app, en Novedades");
}
