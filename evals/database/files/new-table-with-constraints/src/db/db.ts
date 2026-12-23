import { Database } from "bun:sqlite";

import { drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";

export function openDb(path: string) {
  const db = drizzle({ client: new Database(path, { create: true, strict: true }) });
  migrate(db, { migrationsFolder: "./drizzle" });
  return db;
}

export type Db = ReturnType<typeof openDb>;
