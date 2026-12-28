import { openDatabase } from "../src/db/client.js";
import { exportCatalog } from "../src/export/catalog.js";
import { geocodeMissing } from "../src/geocode/run.js";

const db = openDatabase();
try {
  const summary = await geocodeMissing(db, {
    log: console.log,
    reintentar: process.argv.includes("--reintentar"),
  });
  exportCatalog(db);
  console.log("\nGeocoding terminado");
  console.log(`Casas sin punto en la planilla: ${summary.pendientes}`);
  console.log(`Resueltas desde el caché: ${summary.desdeCache}`);
  console.log(`Direcciones consultadas: ${summary.consultadas} (${summary.pedidos} pedidos)`);
  console.log(`Ubicadas por dirección: ${summary.encontradas}`);
  console.log(`Ubicadas solo por zona: ${summary.porZona}`);
  console.log(`Sin ubicar: ${summary.sinUbicar}`);
  if (summary.errores.length > 0) {
    console.log(`Errores: ${summary.errores.length}. Último: ${summary.errores.at(-1)}`);
  }
  if (summary.cortada) {
    console.log("Se cortó antes de terminar. Volvé a correrlo más tarde: sigue donde quedó.");
    process.exitCode = 1;
  }
} finally {
  db.close();
}
