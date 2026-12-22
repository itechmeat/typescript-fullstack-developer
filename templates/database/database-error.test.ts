/**
 * Template: what may leave an adapter when the database fails.
 *
 * E1  no parameter of a failed query is anywhere in the error: not in its
 *     message, stack, fields or causes. Run with a real `DrizzleQueryError`;
 *     `sqlite-proxy` is the driver of Drizzle that needs no database.
 * E2  what somebody needs to find the fault is there: the operation, the
 *     code of the driver and the name of the constraint.
 * E3  an error that is not from the database passes unchanged.
 *
 * Reading: references/database/security.md
 */
import { expect, test } from "bun:test";
import { inspect } from "node:util";

import { DrizzleQueryError, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/sqlite-proxy";

import { databaseErrors, DatabaseError } from "./database-error.ts";
import { accounts } from "./schema.ts";
import { isAccountId, isInvoiceId } from "./subject-port.ts";
import { createInvoiceRepository, systemDeps } from "./subject-repository.ts";
import { createTestDatabase } from "./test-db.ts";

/** Without a name or a shape that a redactor could know. */
const OPAQUE = "blue heron 7731";

const failing = drizzle(async () => {
  throw Object.assign(new Error(`invalid input: "${OPAQUE}"`), {
    errno: "23505",
    constraint: "accounts_email_unique",
  });
});
const query = async () => failing.select().from(accounts).where(eq(accounts.email, OPAQUE));

const thrownBy = async (run: () => Promise<unknown>): Promise<unknown> => {
  try {
    await run();
  } catch (error) {
    return error;
  }
  throw new Error("nothing was thrown");
};
const everything = (value: unknown) => inspect(value, { depth: 10, showHidden: true });

test("E1, E2: a failed query leaves with its code and without its parameters", async () => {
  const raw = await thrownBy(query);
  expect(raw).toBeInstanceOf(DrizzleQueryError);
  expect(everything(raw)).toContain(OPAQUE);

  const safe = await thrownBy(databaseErrors("accounts.find", query));
  expect(safe).toBeInstanceOf(DatabaseError);
  expect(everything(safe)).not.toContain(OPAQUE);
  expect(safe).toMatchObject({
    code: "23505",
    context: { operation: "accounts.find", constraint: "accounts_email_unique" },
  });
});

test("E2: the repository passes no error of the driver on", async () => {
  const database = createTestDatabase();
  const repository = createInvoiceRepository(database.db, systemDeps);
  database.client.run("DROP TABLE invoice_lines");
  database.client.run("DROP TABLE invoices");
  const id = Bun.randomUUIDv7();
  if (!isInvoiceId(id) || !isAccountId(id)) throw new Error("UUIDv7 is not an id");
  const calls = [
    ["invoices.get", () => repository.get(id)],
    ["invoices.listByAccount", () => repository.listByAccount(id, { limit: 1 })],
  ] as const;
  for (const [operation, call] of calls) {
    expect(await thrownBy(call)).toMatchObject({ name: "DatabaseError", context: { operation } });
  }
  database.dispose();
});

test("E3: a bug stays what it is", async () => {
  const bug = new RangeError("not a cursor of this list");
  expect(await thrownBy(databaseErrors("x", () => Promise.reject(bug)))).toBe(bug);
});
