import { Database } from "bun:sqlite";

import { drizzle } from "drizzle-orm/bun-sqlite";

import * as schema from "./schema.ts";

export function openDatabase(path: string) {
  const client = new Database(path, { create: true, strict: true });
  client.run("PRAGMA journal_mode = WAL");
  client.run("PRAGMA foreign_keys = ON");
  return drizzle({ client, schema });
}

export type Db = ReturnType<typeof openDatabase>;
