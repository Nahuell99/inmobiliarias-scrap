import { openDatabase } from "../src/db/client.js";
import { backupCriteria, loadCriteria, recalculate, saveCriteria, sincronizarCriterios } from "../src/db/criteria.js";
import { CRITERIO_CAMPOS, CRITERIO_KEY } from "../src/domain/criteria.js";
import { exportCatalog } from "../src/export/catalog.js";

// Lee data/user/criterios.json y recalcula. Con clave=valor cambia ese criterio antes:
//   npm run criteria:recalc -- precio_maximo_usd=80000
const db = openDatabase();
try {
  sincronizarCriterios(db);
  const { actuales } = loadCriteria(db);
  for (const argument of process.argv.slice(2)) {
    const [key, raw] = argument.split("=");
    const campo = CRITERIO_CAMPOS.find((item) => CRITERIO_KEY[item] === key);
    if (!campo || !raw || !Number.isFinite(Number(raw))) {
      throw new Error(
        `No entiendo "${argument}". Usá clave=valor, por ejemplo precio_maximo_usd=80000.\n` +
          `Claves: ${Object.values(CRITERIO_KEY).join(", ")}`,
      );
    }
    actuales[campo] = Number(raw);
  }
  saveCriteria(db, actuales);
  backupCriteria(db);
  const summary = recalculate(db);
  exportCatalog(db);

  console.log(`Recalculadas ${summary.casas} casas con estos criterios:`);
  for (const campo of CRITERIO_CAMPOS) console.log(`  ${CRITERIO_KEY[campo]}: ${actuales[campo] ?? "sin tope"}`);
  console.log(`  obligatorios: ${[...actuales.obligatorios, ...actuales.rasgos.filter((rasgo) => rasgo.obligatorio).map(({ nombre }) => nombre)].join(", ") || "ninguno"}`);
  for (const [campo, minimo] of Object.entries(actuales.minimos)) console.log(`  ${campo}: ${minimo} o más`);
  console.log("\nResultado:");
  for (const [nombre, total] of Object.entries(summary.conteo)) console.log(`  ${nombre}: ${total}`);
  console.log("\nCambios:");
  const cambios = Object.entries(summary.cambios);
  if (cambios.length === 0) console.log("  ninguno");
  for (const [cambio, total] of cambios) console.log(`  ${cambio}: ${total}`);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  db.close();
}
