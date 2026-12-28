import { parseArgs } from "node:util";
import { openDatabase } from "../src/db/client.js";
import { actualizarCola } from "../src/db/directorio.js";
import { getSource, listSources, saveSources, upsertSource, type SourceRow } from "../src/db/sources.js";
import { adaptadorPorId } from "../src/scrape/adaptadores/index.js";
import { clienteDeDiagnostico, diagnosticar, diagnosticarFuente, diagnosticarTodas } from "../src/scrape/diagnosticar.js";

const { values } = parseArgs({
  options: { url: { type: "string" }, source: { type: "string" }, todas: { type: "boolean" }, pendientes: { type: "boolean" }, nota: { type: "string" } },
});

if (values.url) {
  await probarUrl(values.url);
} else if (values.source || values.todas || values.pendientes) {
  const db = openDatabase();
  try {
    if (values.source) {
      const source = getSource(db, values.source);
      if (!source) throw new Error(`No existe la fuente "${values.source}"`);
      if (values.nota === undefined) mostrar(await diagnosticarFuente(db, source));
      else {
        // Lo que se averiguó mirando la web a mano. Con --nota "" se borra.
        const diagnosticada_at = source.diagnosticada_at ?? new Date().toISOString();
        upsertSource(db, { ...source, diagnosticada_at, nota: values.nota.trim() || null });
        console.log(`${source.nombre}: nota guardada`);
      }
    } else {
      // Las que ya tienen adaptador o salen de Zonaprop no necesitan otra visita.
      const sinResolver = (source: SourceRow) => !source.adapter_id && source.familia !== "zonaprop" && source.web !== null;
      await diagnosticarTodas(db, mostrar, values.todas ? undefined : sinResolver);
      const conteo = new Map<string, number>();
      for (const { familia } of listSources(db)) conteo.set(familia, (conteo.get(familia) ?? 0) + 1);
      console.log("\nFamilias:");
      for (const [familia, cantidad] of conteo) console.log(`  ${familia}: ${cantidad}`);
    }
    actualizarCola(db);
    saveSources(db);
  } finally {
    db.close();
  }
} else {
  console.log('Usá --url <web>, --source <id> [--nota "lo que averiguaste"], --pendientes o --todas');
  process.exitCode = 1;
}

function mostrar({ source, web, diagnostico, error }: Awaited<ReturnType<typeof diagnosticarFuente>>) {
  console.log(`${source.id.padEnd(42)} ${(diagnostico?.familia ?? "sin acceso").padEnd(13)} ${web ?? "-"}${error ? `  ${error}` : ""}`);
}

/** Prueba una web sin guardarla: familia, primera página del listado y una ficha. */
async function probarUrl(url: string) {
  const cliente = clienteDeDiagnostico(new URL(url).hostname);
  const diagnostico = await diagnosticar(new URL(url).origin, cliente);
  console.log(`Familia: ${diagnostico.familia} (confianza ${diagnostico.confianza})`);
  console.log(diagnostico.detalle);
  const adaptador = adaptadorPorId(diagnostico.adaptador);
  if (!adaptador) return;
  const fuente = { id: "prueba", nombre: "Prueba", web: url };
  const tanda = await adaptador.listar(fuente, cliente).next();
  if (tanda.done) return;
  const { avisos } = tanda.value;
  console.log(`Primera página: ${avisos.length} avisos, ${avisos.filter((aviso) => aviso.precio).length} con precio en dólares`);
  const elegido = avisos.find((aviso) => aviso.tipo && aviso.operacion === "venta");
  if (!elegido) return;
  const { aviso } = await adaptador.ficha(elegido.url, fuente, cliente);
  const { descripcion, ...datos } = aviso;
  console.log("Una ficha:", { ...datos, descripcion: descripcion ? `${descripcion.slice(0, 120)}…` : null });
}
