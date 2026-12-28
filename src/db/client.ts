import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { guardarMercados } from "./mercados.js";
import { MIGRATIONS } from "./migrations.js";

export const ROOT_DIR = path.resolve(import.meta.dirname, "../..");
export const DATA_DIR = path.join(ROOT_DIR, "data");
export const DB_PATH = path.join(DATA_DIR, "casa.sqlite");
export const SEED_XLSX_PATH = path.join(
  DATA_DIR,
  "seed",
  "catalogo-lanus-diciembre-2026.xlsx",
);
export const SEED_DIR = path.join(DATA_DIR, "seed");

export function openDatabase(dbPath = DB_PATH): Database.Database {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new Database(dbPath);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  migrate(db);
  return db;
}

export function migrate(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    );
  `);

  const applied = new Set(
    db.prepare("SELECT id FROM schema_migrations").all().map((row) => (row as { id: string }).id),
  );

  const insert = db.prepare(
    "INSERT INTO schema_migrations (id, applied_at) VALUES (?, ?)",
  );

  for (const migration of MIGRATIONS) {
    if (applied.has(migration.id)) continue;
    const run = db.transaction(() => {
      db.exec(migration.sql);
      insert.run(migration.id, new Date().toISOString());
    });
    run();
  }
  guardarMercados(db);
}
