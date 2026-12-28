import fs from "node:fs";
import { openDatabase, SEED_XLSX_PATH } from "../src/db/client.js";
import { tomarTurno } from "../src/db/turno.js";
import { sincronizarCriterios } from "../src/db/criteria.js";
import { MARKS_JSON, saveMarks } from "../src/db/marks.js";
import { importSeed } from "../src/import/seed.js";
import { empezarSinPlanilla } from "../src/import/sin-planilla.js";

try {
  tomarTurno("reimportación de la planilla");
} catch (error) {
  console.error((error as Error).message);
  process.exit(1);
}
const db = openDatabase();
if (!fs.existsSync(SEED_XLSX_PATH)) {
  const { fuentes } = empezarSinPlanilla(db);
  sincronizarCriterios(db);
  db.close();
  console.log(`No hay planilla: la base queda con ${fuentes} inmobiliarias y los criterios en blanco: elegilos en la app o en data/user/criterios.json`);
  console.log("Para traer las casas: npm run update -- --todas");
  process.exit(0);
}
try {
  const summary = await importSeed(db);
  // Si falta el respaldo de marcas, se rehace. Si ya existe, no se toca.
  if (!fs.existsSync(MARKS_JSON)) saveMarks(db);
  sincronizarCriterios(db);
  console.log("Importacion de semilla terminada");
  console.log(`Archivo: ${summary.sourceFile}`);
  console.log(`Propiedades leidas: ${summary.propertiesRead}`);
  console.log(`Propiedades insertadas: ${summary.propertiesInserted}`);
  console.log(`Propiedades actualizadas: ${summary.propertiesUpdated}`);
  console.log(`URLs de aviso faltantes: ${summary.urlsMissing}`);
  console.log(`Coordenadas faltantes: ${summary.coordsMissing}`);
  console.log(`Inmobiliarias: ${summary.sources}`);
  console.log(`Shortlist: ${summary.shortlist}`);
  console.log(`Candidatas: ${summary.candidates}`);
  console.log(`Avisos adicionales: ${summary.extraListings}`);
  console.log(`Criterios: ${summary.criteria}`);
  console.log(`Marcas recuperadas de data/user/marcas.json: ${summary.marksRestored}`);
  console.log(
    `Zonas desconocidas: ${summary.unknownZones.length === 0 ? "ninguna" : summary.unknownZones.join(", ")}`,
  );
} finally {
  db.close();
}
