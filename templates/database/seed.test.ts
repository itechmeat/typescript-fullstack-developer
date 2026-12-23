/**
 * Template: the seed script runs on an empty migrated database, gives the
 * same rows for the same seed number, refuses a database with data or without
 * migrations, and leaves nothing behind when it fails.
 *
 * Reading: references/database/testing.md
 */
import { afterEach, expect, test } from "bun:test";

import { openDatabase } from "./db.ts";
import { accounts, invoices } from "./schema.ts";
import { seedDevelopmentData } from "./seed.ts";
import { createTestDatabase, type TestDatabase } from "./test-db.ts";

const open: TestDatabase[] = [];
afterEach(() => {
  for (const database of open.splice(0)) database.dispose();
});

function fresh(): TestDatabase {
  const database = createTestDatabase();
  open.push(database);
  return database;
}

test("the same seed number gives the same rows", async () => {
  const [first, second] = [fresh(), fresh()];
  await seedDevelopmentData(first);
  await seedDevelopmentData(second);
  const rows = (database: TestDatabase) =>
    database.db.select().from(invoices).orderBy(invoices.id).all();
  expect(rows(first).length).toBeGreaterThan(0);
  expect(rows(second)).toEqual(rows(first));
});

test("a database with data is refused and keeps its rows", async () => {
  const database = fresh();
  await seedDevelopmentData(database);
  const before = database.db.select().from(invoices).all().length;
  await expect(seedDevelopmentData(database)).rejects.toThrow(/not empty/);
  expect(database.db.select().from(invoices).all().length).toBe(before);
});

test("a database without migrations is refused", async () => {
  const handle = openDatabase(":memory:");
  await expect(seedDevelopmentData(handle)).rejects.toThrow(/not migrated/);
  handle.close();
});

test("a failure that already ended the transaction is reported as it is", async () => {
  const database = fresh();
  // SQLite does the same by itself when the disk is full.
  database.client.run(
    "CREATE TRIGGER refuse BEFORE INSERT ON invoice_lines BEGIN SELECT RAISE(ROLLBACK, 'no'); END",
  );
  const failure: unknown = await seedDevelopmentData(database).catch((error: unknown) => error);
  expect(Bun.inspect(failure)).not.toContain("no transaction is active");
  expect(database.db.select().from(accounts).all()).toEqual([]);
});

test("a seed that fails leaves the database empty", async () => {
  const database = fresh();
  database.client.run(
    "CREATE TRIGGER refuse BEFORE INSERT ON invoice_lines BEGIN SELECT RAISE(ABORT, 'no'); END",
  );
  await expect(seedDevelopmentData(database)).rejects.toThrow();
  expect(database.db.select().from(accounts).all()).toEqual([]);
});
