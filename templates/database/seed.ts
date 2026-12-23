/**
 * Template: seed data for development.
 *
 *   bun src/db/seed.ts <database file>      (package script: db:seed)
 *
 * - Runs on a migrated, empty database and refuses any other: it never
 *   deletes data, so it cannot wipe a database that was named by mistake.
 * - It is one transaction: a generator that breaks a constraint leaves the
 *   database empty for the next try.
 * - The same seed number gives the same rows on every machine, so a bug
 *   seen on seeded data can be reproduced.
 * - drizzle-seed 0.3.1 knows the column types, the foreign keys and the
 *   unique indexes. It does not read CHECK constraints or the `enum` of a
 *   text column: every constrained column gets a generator here, or the
 *   insert fails (or, with no CHECK, stores a random string as a status).
 * - Tests do not use this file. A test builds the few rows it names
 *   (see `subject-repository.test.ts`).
 *
 * Exit codes: 0 seeded, 1 the database is not empty or not migrated, 2 usage error.
 * Checked with drizzle-seed 0.3.1 and drizzle-orm 0.45.4.
 * Reading: references/database/testing.md
 */
import { drizzle } from "drizzle-orm/bun-sqlite";
import { seed } from "drizzle-seed";

import { openDatabase, type DatabaseHandle } from "./db.ts";
import { accounts, invoiceLines, invoices } from "./schema.ts";
import { INVOICE_STATUSES } from "./subject-port.ts";

// SUBJECT: the seed number, the amounts and the generator of each constrained column.
const SEED = 20_260_101;

export async function seedDevelopmentData(handle: DatabaseHandle): Promise<void> {
  const migrated = handle.client
    .query<{ n: number }, []>(
      "SELECT count(*) AS n FROM sqlite_schema WHERE name = '__drizzle_migrations'",
    )
    .get();
  if (migrated?.n !== 1) throw new Error("the database is not migrated: run db:migrate first");
  if (handle.db.select().from(accounts).limit(1).all().length > 0)
    throw new Error("the database is not empty: seed data goes only into an empty database");

  // drizzle-seed 0.3.1 does not accept a database typed with a schema; this
  // instance without one shares the connection of the handle.
  const db = drizzle({ client: handle.client });
  handle.client.run("BEGIN IMMEDIATE");
  try {
    await seed(db, { accounts, invoices, invoiceLines }, { seed: SEED }).refine((f) => ({
      accounts: {
        count: 5,
        columns: {
          id: f.uuid(),
          email: f.email(),
          createdAt: f.date({ minDate: "2025-01-01", maxDate: "2025-12-31" }),
        },
        with: { invoices: 4 },
      },
      invoices: {
        columns: {
          id: f.uuid(),
          number: f.valuesFromArray({
            values: Array.from({ length: 20 }, (_, i) => `INV-${String(i + 1).padStart(4, "0")}`),
            isUnique: true,
          }),
          status: f.valuesFromArray({ values: [...INVOICE_STATUSES] }),
          amountMinor: f.int({ minValue: 0, maxValue: 500_000 }),
          currency: f.valuesFromArray({ values: ["EUR", "USD"] }),
          dueOn: f.date({ minDate: "2026-01-01", maxDate: "2026-12-31" }),
          version: f.default({ defaultValue: 1 }),
          createdAt: f.date({ minDate: "2026-01-01", maxDate: "2026-06-30" }),
          updatedAt: f.date({ minDate: "2026-07-01", maxDate: "2026-07-31" }),
        },
        with: { invoiceLines: 3 },
      },
      invoiceLines: {
        columns: {
          id: f.uuid(),
          position: f.int({ minValue: 1, maxValue: 1_000_000, isUnique: true }),
          description: f.loremIpsum({ sentencesCount: 1 }),
          quantity: f.int({ minValue: 1, maxValue: 20 }),
          unitPriceMinor: f.int({ minValue: 0, maxValue: 50_000 }),
        },
      },
    }));
    handle.client.run("COMMIT");
  } catch (error) {
    // SQLite ends the transaction by itself on some errors. A second ROLLBACK would hide the first error.
    if (handle.client.inTransaction) handle.client.run("ROLLBACK");
    throw error;
  }
}

if (import.meta.main) {
  const path = process.argv[2];
  if (path === undefined || path.startsWith("-")) {
    console.error("usage: bun src/db/seed.ts <database file>");
    process.exit(2);
  }
  const handle = openDatabase(path);
  try {
    await seedDevelopmentData(handle);
    console.log(`${path}: seeded with seed ${SEED}`);
  } catch (error) {
    console.error(`${path}: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  } finally {
    handle.close();
  }
}
