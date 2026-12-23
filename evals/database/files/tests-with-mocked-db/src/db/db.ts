import { Database } from "bun:sqlite";

import { drizzle } from "drizzle-orm/bun-sqlite";

export function openDb(path: string) {
  const client = new Database(path, { create: true, strict: true });
  client.run("PRAGMA foreign_keys = ON");
  return drizzle({ client });
}

export type Db = ReturnType<typeof openDb>;
