import { Database } from "bun:sqlite";
import { join } from "node:path";

import { drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";

import * as schema from "./schema.ts";

export function openDatabase(path: string) {
  const sqlite = new Database(path, { create: true });
  sqlite.run("PRAGMA journal_mode = WAL");
  sqlite.run("PRAGMA busy_timeout = 5000");
  sqlite.run("PRAGMA foreign_keys = ON");
  const db = drizzle(sqlite, { schema });
  try {
    migrate(db, { migrationsFolder: join(import.meta.dir, "migrations") });
  } catch (error) {
    console.error(`the migrations failed, ${path} is unchanged`);
    throw error;
  }
  return db;
}

export type Db = ReturnType<typeof openDatabase>;
