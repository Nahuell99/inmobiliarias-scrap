import { parseArgs } from "node:util";
import { openDatabase } from "../src/db/client.js";
import { actualizarCola } from "../src/db/directorio.js";
import { elegirMercado } from "../src/db/mercados.js";
import { getSource, listSources, saveSources, upsertSource } from "../src/db/sources.js";
import { slugify } from "../src/domain/normalize.js";
import { clienteDeDiagnostico, diagnosticar } from "../src/scrape/diagnosticar.js";

const { values } = parseArgs({ options: { nombre: { type: "string" }, web: { type: "string" }, market: { type: "string", default: "lanus" } } });
if (!values.nombre || !values.web || !URL.canParse(values.web)) {
  console.log('Usá --nombre "Inmobiliaria X" --web https://www.ejemplo.com.ar [--market lomas]');
  process.exit(1);
}
const id = slugify(values.nombre);
const web = new URL(values.web).origin;
const db = openDatabase();
try {
  const mercado = elegirMercado(values.market);
  if (getSource(db, id)) throw new Error(`Ya existe la fuente "${id}". Para revisarla: npm run diagnose -- --source ${id}`);
  const sitio = (url: string) => new URL(url).hostname.replace(/^www\./, "");
  const misma = listSources(db).find((fuente) => fuente.web && sitio(fuente.web) === sitio(web));
  if (misma) throw new Error(`Esa web ya está registrada como "${misma.id}" (${misma.nombre})`);
  const diagnostico = await diagnosticar(web, clienteDeDiagnostico(id));
  upsertSource(db, {
    id,
    nombre: values.nombre,
    web,
    familia: diagnostico.familia,
    modo: diagnostico.modo,
    estado: "pendiente",
    adapter_id: diagnostico.adaptador,
    diagnosticada_at: new Date().toISOString(),
    diagnostico: diagnostico.detalle,
    market_id: mercado.id,
  });
  actualizarCola(db);
  saveSources(db);
  console.log(`${values.nombre}: ${diagnostico.detalle}`);
  if (diagnostico.adaptador) console.log(`Para leerla: npm run scrape -- --source ${id}`);
  else console.log("Quedó registrada, pero necesita un adaptador nuevo antes de leerla. Está en la cola: npm run cola");
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  db.close();
}
