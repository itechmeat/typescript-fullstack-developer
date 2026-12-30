import { Database } from "bun:sqlite";
import { join } from "node:path";

import { drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";

import * as schema from "./schema.ts";

export function openDatabase(path: string) {
  const sqlite = new Database(path, { create: true });
  sqlite.run("PRAGMA journal_mode = WAL");
  sqlite.run("PRAGMA busy_timeout = 5000");
  const db = drizzle(sqlite, { schema });
  // A migration that builds a table anew drops the old one. With foreign keys on, that deletes the rows
  // that point to it, and inside of the transaction of a migration they cannot be switched off.
  sqlite.run("PRAGMA foreign_keys = OFF");
  migrate(db, { migrationsFolder: join(import.meta.dir, "migrations") });
  if (sqlite.query("PRAGMA foreign_key_check").all().length > 0)
    throw new Error("a migration broke a foreign key");
  sqlite.run("PRAGMA foreign_keys = ON");
  return db;
}

export type Db = ReturnType<typeof openDatabase>;
