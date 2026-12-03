import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { drizzle, type SqliteRemoteDatabase } from "drizzle-orm/sqlite-proxy";
import { ROOT_DIR } from "../sam/paths.ts";
import { SEED_PRODUCTS } from "../store/seed.ts";
import * as schema from "./schema.ts";

// SQLite via Drizzle. The database engine is Node's built-in `node:sqlite` (no native add-on to compile);
// Drizzle talks to it through its "sqlite-proxy" driver (a small callback below).
// File: app/data/sam.sqlite (git-ignored). SAM_DB_FILE can point elsewhere (tests use a temp file).
//
// Two connections:
//  - getDb():         read-write. Chat history, and the one-time product seed.
//  - getReadOnlyDb(): READ-ONLY (SQLite refuses every write). Sam's tools and the store page use only this one.

export type ChatDb = SqliteRemoteDatabase<typeof schema>;

let db: ChatDb | null = null;
let readDb: ChatDb | null = null;

function dbFile(): string {
  return process.env.SAM_DB_FILE ?? path.join(ROOT_DIR, "app", "data", "sam.sqlite");
}

function wrap(sqlite: DatabaseSync): ChatDb {
  return drizzle(
    async (sql, params, method) => {
      const stmt = sqlite.prepare(sql);
      if (method === "run") {
        stmt.run(...params);
        return { rows: [] };
      }
      stmt.setReturnArrays(true);
      if (method === "get") {
        // Drizzle expects one row (array of values) or undefined.
        return { rows: stmt.get(...params) as unknown as unknown[] };
      }
      return { rows: stmt.all(...params) as unknown as unknown[] };
    },
    { schema },
  );
}

/** Inserts the made-up demo products once, only if the table is empty (see store/seed.ts). */
function seedProducts(sqlite: DatabaseSync) {
  const row = sqlite.prepare("SELECT COUNT(*) AS n FROM products").get() as { n: number };
  if (row.n > 0) return;
  const insert = sqlite.prepare(
    "INSERT INTO products (id, name, aliases, category, price_aed, stock_count, warranty, active) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
  );
  sqlite.exec("BEGIN");
  try {
    for (const p of SEED_PRODUCTS) {
      insert.run(p.id, p.name, JSON.stringify(p.aliases), p.category, p.priceAed, p.stockCount, p.warranty, p.active ? 1 : 0);
    }
    sqlite.exec("COMMIT");
  } catch (err) {
    sqlite.exec("ROLLBACK");
    throw err;
  }
}

/** Opens the database once (lazily, so `next build` never touches it), creates the tables and seeds products. */
export function getDb(): ChatDb {
  if (db) return db;
  const file = dbFile();
  if (file === ":memory:") throw new Error("SAM_DB_FILE must be a file (the read-only connection needs one).");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const sqlite = new DatabaseSync(file);
  sqlite.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
  sqlite.exec(schema.CREATE_TABLES_SQL);
  seedProducts(sqlite);
  db = wrap(sqlite);
  return db;
}

/**
 * Read-only connection for Sam's tools and the store page. Opened with SQLite's readOnly flag AND
 * `query_only`, so no tool can ever change a price or stock, even by mistake.
 */
export function getReadOnlyDb(): ChatDb {
  if (readDb) return readDb;
  getDb(); // make sure the file, tables and seed exist first
  const sqlite = new DatabaseSync(dbFile(), { readOnly: true });
  sqlite.exec("PRAGMA query_only = ON;");
  readDb = wrap(sqlite);
  return readDb;
}
