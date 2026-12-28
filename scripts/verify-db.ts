import { openDatabase } from "../src/db/client.js";

const db = openDatabase();
try {
  const counts = db
    .prepare(
      `SELECT
         (SELECT COUNT(*) FROM properties) AS properties,
         (SELECT COUNT(*) FROM listings WHERE rol = 'principal') AS listings,
         (SELECT COUNT(*) FROM listings WHERE rol = 'adicional') AS extra_listings,
         (SELECT COUNT(*) FROM sources) AS sources,
         (SELECT COUNT(*) FROM criteria) AS criteria,
         (SELECT COUNT(*) FROM shortlist) AS shortlist,
         (SELECT COUNT(*) FROM candidates) AS candidates,
         (SELECT COUNT(*) FROM listings WHERE url_aviso IS NOT NULL) AS listings_with_url`,
    )
    .get();
  const sample = db
    .prepare(
      `SELECT p.id, p.direccion_publicada, p.zona, p.precio_referencia, l.url_aviso, p.lat, p.lng
       FROM properties p
       JOIN listings l ON l.property_id = p.id AND l.rol = 'principal'
       WHERE p.id = 80`,
    )
    .get();
  const budget = db
    .prepare("SELECT key, value_number FROM criteria WHERE key = 'precio_maximo_usd'")
    .get();
  console.log(JSON.stringify({ counts, sample, budget }, null, 2));
} finally {
  db.close();
}
