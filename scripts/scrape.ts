import { parseArgs } from "node:util";
import { openDatabase } from "../src/db/client.js";
import { getSource, listSources, saveSources, type SourceRow } from "../src/db/sources.js";
import { elegirMercado } from "../src/db/mercados.js";
import { tomarTurno } from "../src/db/turno.js";
import { exportCatalog } from "../src/export/catalog.js";
import { ADAPTADORES, adaptadorPorId } from "../src/scrape/adaptadores/index.js";
import { idZonaprop, PRINCIPAL, type Mercado } from "../src/domain/mercados.js";
import { asegurarZonaprop } from "../src/scrape/actualizar.js";
import { correr, type Resumen } from "../src/scrape/correr.js";

const { values } = parseArgs({
  options: {
    source: { type: "string" },
    familia: { type: "string" },
    market: { type: "string" },
    fichas: { type: "string" },
    "max-pedidos": { type: "string" },
    "desde-cero": { type: "boolean" },
    reprocesar: { type: "boolean" },
    archivos: { type: "string" },
    forzar: { type: "boolean" },
  },
});

const interrupcion = new AbortController();
process.once("SIGINT", () => {
  console.log("\nCortando. Lo leído queda guardado y la próxima corrida sigue desde acá.");
  interrupcion.abort();
});

try {
  tomarTurno(`scrape de ${values.source ?? values.familia ?? "?"}`);
} catch (error) {
  console.error((error as Error).message);
  process.exit(1);
}
const db = openDatabase();
try {
  const mercado = values.market === undefined ? null : elegirMercado(values.market);
  const elegidas = elegirFuentes(mercado);
  const resumenes: Resumen[] = [];
  for (const fuente of elegidas) {
    if (interrupcion.signal.aborted) break;
    console.log(`\n${fuente.nombre} (${fuente.web})`);
    try {
      const resumen = await correr(db, { ...fuente, web: fuente.web! }, adaptadorPorId(fuente.adapter_id)!, {
        fichas: numero("fichas"),
        maxPedidos: numero("max-pedidos"),
        desdeCero: values["desde-cero"],
        reprocesar: values.reprocesar,
        archivos: values.archivos,
        forzar: values.forzar,
        signal: interrupcion.signal,
        avisar: (mensaje) => console.log(`  ${mensaje}`),
      });
      mostrar(resumen);
      resumenes.push(resumen);
    } catch (error) {
      // Una fuente que falla no frena a las demás.
      console.error(`  ${error instanceof Error ? error.message : error}`);
      process.exitCode = 1;
    }
  }
  saveSources(db);
  exportCatalog(db);
  if (elegidas.length > 1) mostrarTotal(resumenes, elegidas.length);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  db.close();
}

function elegirFuentes(mercado: Mercado | null): SourceRow[] {
  if (values.source) {
    // Un portal tiene una fuente por mercado: --source zonaprop --market lomas.
    const portal = values.source === "zonaprop";
    if (portal) asegurarZonaprop(db, mercado ?? PRINCIPAL);
    const fuente = getSource(db, portal ? idZonaprop(mercado ?? PRINCIPAL) : values.source);
    if (!fuente) throw new Error(`No existe la fuente "${values.source}"`);
    if (!fuente.adapter_id || !fuente.web) {
      throw new Error(`${fuente.nombre} no tiene adaptador (${fuente.diagnostico ?? "sin diagnóstico"}). Probá npm run diagnose -- --source ${fuente.id}`);
    }
    return [fuente];
  }
  if (values.familia) {
    if (!adaptadorPorId(values.familia)) {
      throw new Error(`Familias con adaptador: ${ADAPTADORES.map((adaptador) => adaptador.id).join(", ")}`);
    }
    const fuentes = listSources(db).filter(
      (fuente) => fuente.adapter_id === values.familia && fuente.web && (!mercado || fuente.market_id === mercado.id),
    );
    if (fuentes.length === 0) throw new Error("No hay fuentes de esa familia. Corré npm run diagnose -- --todas");
    return fuentes;
  }
  throw new Error("Usá --source <id> o --familia <id>. Para todas las que ya se leyeron: npm run update");
}

function numero(opcion: "fichas" | "max-pedidos"): number | undefined {
  const valor = values[opcion];
  if (valor === undefined) return undefined;
  const leido = Number(valor);
  if (!Number.isInteger(leido) || leido < 0) throw new Error(`--${opcion} tiene que ser un número entero`);
  return leido;
}

function mostrar(resumen: Resumen): void {
  console.log(`  Corrida ${resumen.corrida}: ${resumen.estado}${resumen.motivo ? ` (${resumen.motivo})` : ""}`);
  console.log(
    `  Leídos ${resumen.leidos}, nuevos ${resumen.nuevos}, actualizados ${resumen.actualizados}, cambios de precio ${resumen.precios}, ya no publicados ${resumen.bajas}, fichas ${resumen.fichas}, pedidos ${resumen.pedidos}, errores ${resumen.errores.length}`,
  );
  for (const error of resumen.errores.slice(0, 5)) console.log(`    ${error}`);
}

function mostrarTotal(resumenes: Resumen[], fuentes: number): void {
  const suma = (campo: "leidos" | "nuevos" | "precios" | "bajas") =>
    resumenes.reduce((total, resumen) => total + resumen[campo], 0);
  const completas = resumenes.filter((resumen) => resumen.estado === "completa").length;
  console.log(`\nTotal: ${completas} de ${fuentes} fuentes completas. Leídos ${suma("leidos")}, nuevos ${suma("nuevos")}, cambios de precio ${suma("precios")}, ya no publicados ${suma("bajas")}`);
}
