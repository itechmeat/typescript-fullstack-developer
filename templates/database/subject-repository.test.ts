/**
 * Template: tests of a repository against a real temporary database.
 *
 * Statements, strongest evidence first:
 *   R1  law: for every new invoice, `get` after `add` returns it as given,
 *       with an identity and version 1 (the mapping loses nothing).
 *   R2  law: for every set of invoices of an account and every page size,
 *       walking the pages returns each invoice exactly once, newest first,
 *       also when several share one creation time.
 *   R3  a save writes every field and line of the current copy; a copy that
 *       is no longer current, a number in use and an invoice of another
 *       account are refused.
 *   R4  the database itself refuses a row the types would let through:
 *       a status outside the closed set, an amount that is negative or no
 *       integer, a date that does not exist. Constraints are the first line of the invariants.
 * Each law runs once on the real repository and once on a seeded fault,
 * which it must catch.
 *
 * Reading: references/database/testing.md
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { desc, eq } from "drizzle-orm";
import * as fc from "fast-check";

import { accounts, invoices } from "./schema.ts";
import {
  INVOICE_STATUSES,
  isAccountId,
  isCurrencyCode,
  isCursor,
  isIsoDate,
  isMinorUnits,
  type AccountId,
  type Invoice,
  type InvoiceRepository,
  type InvoiceSummary,
  type NewInvoice,
} from "./subject-port.ts";
import { createInvoiceRepository } from "./subject-repository.ts";
import { createTestDatabase, type TestDatabase } from "./test-db.ts";

let database: TestDatabase;
let repository: InvoiceRepository;
let clock = Date.UTC(2026, 0, 1);

beforeAll(() => {
  database = createTestDatabase();
  repository = createInvoiceRepository(database.db, {
    now: () => new Date(clock),
    newId: () => Bun.randomUUIDv7(),
  });
});
afterAll(() => database.dispose());

function newAccount(): AccountId {
  const id = Bun.randomUUIDv7();
  if (!isAccountId(id)) throw new Error("UUIDv7 is not an account id");
  database.db
    .insert(accounts)
    .values({ id, email: `${id}@example.test`, createdAt: new Date(clock) })
    .run();
  return id;
}

function brand<T, U extends T>(value: T, check: (value: T) => value is U): U {
  if (!check(value)) throw new Error(`fixture value ${String(value)} is not valid`);
  return value;
}

// SUBJECT: valid new invoices, generated for the laws and fixed for the examples ---

type InvoiceBody = Omit<NewInvoice, "accountId" | "number">;

const invoiceBody: fc.Arbitrary<InvoiceBody> = fc.record({
  status: fc.constantFrom(...INVOICE_STATUSES),
  total: fc.record({
    amount: fc.integer({ min: 0, max: 10_000_000 }).map((n) => brand(n, isMinorUnits)),
    currency: fc.constantFrom("EUR", "USD", "JPY").map((c) => brand(c, isCurrencyCode)),
  }),
  dueOn: fc
    .date({ min: new Date("2000-01-01"), max: new Date("2099-12-31"), noInvalidDate: true })
    .map((d) => brand(d.toISOString().slice(0, 10), isIsoDate)),
  lines: fc.array(
    fc.record({
      description: fc.string({ minLength: 1, maxLength: 80 }),
      quantity: fc.integer({ min: 1, max: 1000 }),
      unitPrice: fc.integer({ min: 0, max: 100_000 }).map((n) => brand(n, isMinorUnits)),
    }),
    { maxLength: 5 },
  ),
});

const exampleInvoice = (accountId: AccountId, number: string): NewInvoice => ({
  accountId,
  number,
  status: "draft",
  total: { amount: brand(12_50, isMinorUnits), currency: brand("EUR", isCurrencyCode) },
  dueOn: brand("2026-03-31", isIsoDate),
  lines: [{ description: "Consulting", quantity: 1, unitPrice: brand(12_50, isMinorUnits) }],
});

let counter = 0;
const nextNumber = () => `INV-${String(++counter).padStart(6, "0")}`;

// Laws as factories: the same law runs on the subject and on a seeded fault ----

const roundTrip = (repo: InvoiceRepository) =>
  fc.property(invoiceBody, async (body) => {
    const invoice: NewInvoice = { ...body, accountId: newAccount(), number: nextNumber() };
    const added = await repo.add(invoice);
    if (!added.ok) throw new Error(`add refused: ${added.refusal}`);
    const loaded = await repo.get(invoice.accountId, added.invoice.id);
    expect(loaded).toEqual({ ...invoice, id: added.invoice.id, version: 1 });
  });

const pagesCoverEveryInvoiceOnce = (repo: InvoiceRepository) =>
  fc.property(
    fc.array(fc.tuple(fc.integer({ min: 0, max: 3 }), invoiceBody), { maxLength: 12 }),
    fc.integer({ min: 1, max: 5 }),
    async (bodies, pageSize) => {
      const accountId = newAccount();
      const ids: string[] = [];
      for (const [step, body] of bodies) {
        clock += step; // a step of 0 gives two invoices the same creation time
        const added = await repo.add({ ...body, accountId, number: nextNumber() });
        if (!added.ok) throw new Error(`add refused: ${added.refusal}`);
        ids.push(added.invoice.id);
      }
      const seen: InvoiceSummary[] = [];
      let page = await repo.listByAccount(accountId, { limit: pageSize });
      seen.push(...page.items);
      // Bounded: a cursor that does not move must fail the law, not hang it.
      for (let pages = 1; page.next !== undefined; pages++) {
        if (pages > ids.length + 1) throw new Error(`more than ${ids.length + 1} pages`);
        page = await repo.listByAccount(accountId, { limit: pageSize, after: page.next });
        seen.push(...page.items);
      }
      // Reference: the same rows in the order of a plain query, compared whole.
      const expected = database.db
        .select({ id: invoices.id })
        .from(invoices)
        .where(eq(invoices.accountId, accountId))
        .orderBy(desc(invoices.createdAt), desc(invoices.id))
        .all()
        .map((row) => row.id);
      expect(expected.toSorted()).toEqual(ids.toSorted());
      expect(seen.map((item): string => item.id)).toEqual(expected);
    },
  );

// Seeded faults: the smallest plausible mistakes ------------------------------

/** Returns the lines in the reverse order, as a mapper that forgets to sort them. */
const linesReversed = (repo: InvoiceRepository): InvoiceRepository => ({
  ...repo,
  get: async (accountId, id) => {
    const invoice = await repo.get(accountId, id);
    return invoice && { ...invoice, lines: invoice.lines.toReversed() };
  },
});

/** Repeats the last item of the previous page, as `<=` in place of `<` would. */
const boundaryRepeated = (repo: InvoiceRepository): InvoiceRepository => {
  let previousLast: InvoiceSummary | undefined;
  return {
    ...repo,
    listByAccount: async (accountId, page) => {
      const result = await repo.listByAccount(accountId, page);
      const items =
        page.after !== undefined && previousLast !== undefined
          ? [previousLast, ...result.items]
          : result.items;
      previousLast = result.items.at(-1);
      return { ...result, items };
    },
  };
};

describe("invoice repository", () => {
  test("R1 law: get after add returns the invoice as given", async () => {
    await fc.assert(roundTrip(repository), { numRuns: 60 });
  });

  test("R1 the law catches a seeded fault: lines in the wrong order", async () => {
    await expect(
      fc.assert(roundTrip(linesReversed(repository)), { numRuns: 200 }),
    ).rejects.toThrow();
  });

  test("R2 law: the pages return every invoice once, newest first", async () => {
    await fc.assert(pagesCoverEveryInvoiceOnce(repository), { numRuns: 40 });
  });

  test("R2 the law catches a seeded fault: the boundary item repeated", async () => {
    await expect(
      fc.assert(pagesCoverEveryInvoiceOnce(boundaryRepeated(repository)), { numRuns: 100 }),
    ).rejects.toThrow();
  });

  test("R3 a stale copy is refused and the current copy saves", async () => {
    const added = await repository.add(exampleInvoice(newAccount(), nextNumber()));
    if (!added.ok) throw new Error(added.refusal);
    const changed: Invoice = {
      ...added.invoice,
      number: nextNumber(),
      status: "issued",
      total: { amount: brand(99, isMinorUnits), currency: brand("USD", isCurrencyCode) },
      dueOn: brand("2027-01-31", isIsoDate),
      lines: [
        { description: "Travel", quantity: 2, unitPrice: brand(7, isMinorUnits) },
        ...added.invoice.lines,
      ],
    };
    expect(await repository.save(changed)).toEqual({
      ok: true,
      invoice: { ...changed, version: 2 },
    });
    expect(await repository.save({ ...added.invoice, status: "void" })).toEqual({
      ok: false,
      refusal: "stale-version",
    });
  });

  test("R3 an invoice of another account is not found, by get and by save", async () => {
    const added = await repository.add(exampleInvoice(newAccount(), nextNumber()));
    if (!added.ok) throw new Error(added.refusal);
    const { invoice } = added;
    const other = newAccount();
    expect(await repository.get(other, invoice.id)).toBeUndefined();
    expect(await repository.save({ ...invoice, accountId: other, status: "void" })).toEqual({
      ok: false,
      refusal: "not-found",
    });
    expect(await repository.get(invoice.accountId, invoice.id)).toEqual(invoice);
  });

  test("a limit outside 1 to 100, or no number, still gives a page", async () => {
    const accountId = newAccount();
    for (let i = 0; i < 101; i++) await repository.add(exampleInvoice(accountId, nextNumber()));
    const sizes = [Number.NaN, 0, 1.5, 1000].map(
      async (limit) => (await repository.listByAccount(accountId, { limit })).items.length,
    );
    expect(await Promise.all(sizes)).toEqual([1, 1, 1, 100]);
  });

  test("a duplicate number is refused within one account, and allowed in another", async () => {
    const accountId = newAccount();
    const invoice = exampleInvoice(accountId, "INV-DUP");
    expect((await repository.add(invoice)).ok).toBe(true);
    expect(await repository.add(invoice)).toEqual({ ok: false, refusal: "duplicate-number" });
    const second = await repository.add({ ...invoice, number: nextNumber() });
    expect(second.ok && (await repository.save({ ...second.invoice, number: "INV-DUP" }))).toEqual({
      ok: false,
      refusal: "duplicate-number",
    });
    expect((await repository.add({ ...invoice, accountId: newAccount() })).ok).toBe(true);
  });

  test("an invoice of an unknown account is refused", async () => {
    const unknown = brand(Bun.randomUUIDv7(), isAccountId);
    expect(await repository.add(exampleInvoice(unknown, "X"))).toEqual({
      ok: false,
      refusal: "unknown-account",
    });
  });

  test("a cursor the repository did not make is refused", async () => {
    const after = brand(Buffer.from("not-a-cursor").toString("base64url"), isCursor);
    await expect(repository.listByAccount(newAccount(), { limit: 5, after })).rejects.toThrow(
      RangeError,
    );
  });
});

describe("R4 the database refuses what the types allow", () => {
  const row = (accountId: string, overrides: Partial<typeof invoices.$inferInsert>) => ({
    id: Bun.randomUUIDv7(),
    accountId,
    number: nextNumber(),
    status: "draft" as const,
    amountMinor: 100,
    currency: "EUR",
    dueOn: "2026-02-28",
    createdAt: new Date(clock),
    updatedAt: new Date(clock),
    ...overrides,
  });
  const insert = (values: ReturnType<typeof row>) =>
    database.db.insert(invoices).values(values).run();

  test("every status of the closed set is accepted, and nothing else", () => {
    const accountId = newAccount();
    for (const status of INVOICE_STATUSES)
      expect(() => insert(row(accountId, { status }))).not.toThrow();
    // Raw SQL, as a caller that skipped the types would write it.
    const raw = row(accountId, {});
    expect(() =>
      database.client.run(
        "INSERT INTO invoices (id, account_id, number, status, amount_minor, currency, due_on, created_at, updated_at) VALUES (?, ?, ?, 'archived', 100, 'EUR', '2026-01-31', 0, 0)",
        [raw.id, raw.accountId, raw.number],
      ),
    ).toThrow(/invoices_status_known/);
  });

  test("a negative amount or a fraction is refused, zero is accepted", () => {
    const accountId = newAccount();
    expect(() => insert(row(accountId, { amountMinor: 0 }))).not.toThrow();
    for (const amountMinor of [-1, 1.5])
      expect(() => insert(row(accountId, { amountMinor }))).toThrow(/invoices_amount_nonnegative/);
  });

  test("a date that does not exist is refused, the last day of the month is accepted", () => {
    const accountId = newAccount();
    expect(() => insert(row(accountId, { dueOn: "2028-02-29" }))).not.toThrow();
    expect(() => insert(row(accountId, { dueOn: "2026-02-30" }))).toThrow(/invoices_due_on_date/);
    // The guard of the domain agrees, and answers for a month that no calendar has.
    expect(["2028-02-29", "2026-02-30", "2026-13-45"].map(isIsoDate)).toEqual([true, false, false]);
  });
});
