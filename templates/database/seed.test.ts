/**
 * Template: the seed script runs on an empty migrated database, gives the
 * same rows for the same seed number, and refuses a database with data.
 *
 * Reading: references/database/testing.md
 */
import { afterEach, expect, test } from "bun:test";

import { invoices } from "./schema.ts";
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
