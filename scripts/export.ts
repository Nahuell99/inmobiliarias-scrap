import { openDatabase } from "../src/db/client.js";
import { exportCatalog, PROPERTIES_GEOJSON, PROPERTIES_JSON } from "../src/export/catalog.js";

const db = openDatabase();
try {
  const { payload, geojson } = exportCatalog(db);
  console.log(`Exportadas ${payload.properties.length} propiedades, ${geojson.features.length} con ubicación`);
  console.log(PROPERTIES_JSON);
  console.log(PROPERTIES_GEOJSON);
} finally {
  db.close();
}
