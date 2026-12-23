import { Database } from "bun:sqlite";

import { drizzle } from "drizzle-orm/bun-sqlite";

import * as schema from "./schema.ts";

export function openDb(file: string) {
  const client = new Database(file, { create: true });
  client.run(
    `CREATE TABLE IF NOT EXISTS orders (id TEXT PRIMARY KEY, customer_id TEXT NOT NULL, total INTEGER NOT NULL)`,
  );
  client.run(
    `CREATE TABLE IF NOT EXISTS order_items (id TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES orders(id), sku TEXT NOT NULL, quantity INTEGER NOT NULL CHECK (quantity > 0))`,
  );
  client.run(`CREATE TABLE IF NOT EXISTS stock (sku TEXT PRIMARY KEY, quantity INTEGER NOT NULL)`);
  return drizzle({ client, schema });
}

export type Db = ReturnType<typeof openDb>;
