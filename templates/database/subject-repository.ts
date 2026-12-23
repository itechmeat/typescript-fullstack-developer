/**
 * Template: a repository as an adapter behind the port of the domain,
 * on Drizzle over `bun:sqlite`.
 *
 * - Rows never leave this module. `toInvoice` turns rows into the domain
 *   type and checks what the domain promises (a bad stored value throws:
 *   it is a bug or a missed migration, not a user error).
 * - Writes run in a synchronous transaction with BEGIN IMMEDIATE. The
 *   `bun:sqlite` driver of Drizzle commits when the callback returns: an
 *   `async` callback commits at its first `await`, and an error after it
 *   rolls nothing back. Every builder inside ends in `.run()`, `.all()` or
 *   `.get()`; a builder that is not run sends nothing.
 * - A lost update is refused by the version column (optimistic
 *   concurrency); a duplicate number by ON CONFLICT DO NOTHING, so no error
 *   text is parsed. Constraint errors that remain are mapped by their code,
 *   and any other failure leaves as a `DatabaseError` without parameters.
 * - Every statement names the account: an invoice of another account is not
 *   found, whatever id the caller sends.
 * - Lists are paged by key, `(created_at, id)` after the cursor, which the
 *   index `invoices_account_created_idx` serves; never by OFFSET.
 * - The clock and the identifiers come in as parameters, so tests fix them.
 *
 * Replace the block marked SUBJECT with the real aggregate.
 * Checked with drizzle-orm 0.45.4 on Bun 1.5.0.
 * Reading: references/database/repositories.md, references/database/queries.md,
 * references/database/transactions.md
 */
import { SQLiteError } from "bun:sqlite";

import { and, desc, eq, sql } from "drizzle-orm";

import { databaseErrors } from "./database-error.ts";
import type { Db } from "./db.ts";
import { invoiceLines, invoices } from "./schema.ts";
import {
  isAccountId,
  isCurrencyCode,
  isCursor,
  isInvoiceId,
  isIsoDate,
  isMinorUnits,
  type AccountId,
  type Cursor,
  type Invoice,
  type InvoiceLine,
  type InvoiceRepository,
  type InvoiceSummary,
  type Page,
  type SaveResult,
} from "./subject-port.ts";

export interface RepositoryDeps {
  readonly now: () => Date;
  readonly newId: () => string;
}

/** The production dependencies: the system clock and UUIDv7, which sort by time. */
export const systemDeps: RepositoryDeps = {
  now: () => new Date(),
  newId: () => Bun.randomUUIDv7(),
};

const MAX_PAGE = 100;

// SUBJECT ----------------------------------------------------------------------

type InvoiceRow = typeof invoices.$inferSelect;
type LineRow = typeof invoiceLines.$inferSelect;

/** Data this program wrote: a value outside the domain is a bug, so it throws, without the value. */
function must<T, U extends T>(value: T, check: (value: T) => value is U, what: string): U {
  if (!check(value)) throw new Error(`stored ${what} is not valid`);
  return value;
}

function toSummary(row: InvoiceRow): InvoiceSummary {
  return {
    id: must(row.id, isInvoiceId, "invoice id"),
    accountId: must(row.accountId, isAccountId, "account id"),
    number: row.number,
    status: row.status,
    total: {
      amount: must(row.amountMinor, isMinorUnits, "amount"),
      currency: must(row.currency, isCurrencyCode, "currency"),
    },
    dueOn: must(row.dueOn, isIsoDate, "due date"),
    version: row.version,
  };
}

function toInvoice(row: InvoiceRow, lines: readonly LineRow[]): Invoice {
  return {
    ...toSummary(row),
    lines: lines
      .toSorted((a, b) => a.position - b.position)
      .map((line): InvoiceLine => ({
        description: line.description,
        quantity: line.quantity,
        unitPrice: must(line.unitPriceMinor, isMinorUnits, "unit price"),
      })),
  };
}

function lineRows(invoiceId: string, lines: readonly InvoiceLine[], newId: () => string) {
  return lines.map((line, index) => ({
    id: newId(),
    invoiceId,
    position: index + 1,
    description: line.description,
    quantity: line.quantity,
    unitPriceMinor: line.unitPrice,
  }));
}

function encodeCursor(row: Pick<InvoiceRow, "createdAt" | "id">): Cursor {
  const text = Buffer.from(`${row.createdAt.getTime()}.${row.id}`).toString("base64url");
  return must(text, isCursor, "cursor");
}

function decodeCursor(cursor: Cursor): { readonly at: number; readonly id: string } {
  const [at, id] = Buffer.from(cursor, "base64url").toString().split(".");
  if (at === undefined || id === undefined || !/^\d+$/.test(at) || !isInvoiceId(id))
    throw new RangeError("not a cursor of this list");
  return { at: Number(at), id };
}

/** The condition of every statement on one invoice. */
const owned = (accountId: AccountId, id: string) =>
  and(eq(invoices.id, id), eq(invoices.accountId, accountId));

const isConstraint = (error: unknown, code: string): boolean =>
  error instanceof SQLiteError && error.code === code;

// ------------------------------------------------------------------------------

export function createInvoiceRepository(db: Db, deps: RepositoryDeps): InvoiceRepository {
  const load = (accountId: AccountId, id: string): Invoice | undefined => {
    const row = db.query.invoices
      .findFirst({ where: owned(accountId, id), with: { lines: true } })
      .sync();
    return row === undefined ? undefined : toInvoice(row, row.lines);
  };

  return {
    get: databaseErrors("invoices.get", async (accountId, id) => load(accountId, id)),

    add: databaseErrors("invoices.add", async (invoice): Promise<SaveResult> => {
      const id = deps.newId();
      const now = deps.now();
      try {
        const added = db.transaction(
          (tx) => {
            const inserted = tx
              .insert(invoices)
              .values({
                id,
                accountId: invoice.accountId,
                number: invoice.number,
                status: invoice.status,
                amountMinor: invoice.total.amount,
                currency: invoice.total.currency,
                dueOn: invoice.dueOn,
                version: 1,
                createdAt: now,
                updatedAt: now,
              })
              .onConflictDoNothing({ target: [invoices.accountId, invoices.number] })
              .returning({ id: invoices.id })
              .all();
            if (inserted.length === 0) return false;
            if (invoice.lines.length > 0)
              tx.insert(invoiceLines)
                .values(lineRows(id, invoice.lines, deps.newId))
                .run();
            return true;
          },
          { behavior: "immediate" },
        );
        if (!added) return { ok: false, refusal: "duplicate-number" };
      } catch (error) {
        if (isConstraint(error, "SQLITE_CONSTRAINT_FOREIGNKEY"))
          return { ok: false, refusal: "unknown-account" };
        throw error;
      }
      const stored = load(invoice.accountId, id);
      if (stored === undefined) throw new Error(`invoice ${id} vanished after insert`);
      return { ok: true, invoice: stored };
    }),

    save: databaseErrors("invoices.save", async (invoice): Promise<SaveResult> => {
      try {
        const outcome = db.transaction(
          (tx) => {
            const updated = tx
              .update(invoices)
              .set({
                number: invoice.number,
                status: invoice.status,
                amountMinor: invoice.total.amount,
                currency: invoice.total.currency,
                dueOn: invoice.dueOn,
                version: sql`${invoices.version} + 1`,
                updatedAt: deps.now(),
              })
              .where(
                and(owned(invoice.accountId, invoice.id), eq(invoices.version, invoice.version)),
              )
              .returning({ id: invoices.id })
              .all();
            if (updated.length === 0) {
              const exists = tx
                .select({ id: invoices.id })
                .from(invoices)
                .where(owned(invoice.accountId, invoice.id))
                .get();
              return exists === undefined ? "not-found" : "stale-version";
            }
            tx.delete(invoiceLines).where(eq(invoiceLines.invoiceId, invoice.id)).run();
            if (invoice.lines.length > 0)
              tx.insert(invoiceLines)
                .values(lineRows(invoice.id, invoice.lines, deps.newId))
                .run();
            return "saved";
          },
          { behavior: "immediate" },
        );
        if (outcome !== "saved") return { ok: false, refusal: outcome };
      } catch (error) {
        if (isConstraint(error, "SQLITE_CONSTRAINT_UNIQUE"))
          return { ok: false, refusal: "duplicate-number" };
        throw error;
      }
      const stored = load(invoice.accountId, invoice.id);
      if (stored === undefined) throw new Error(`invoice ${invoice.id} vanished after save`);
      return { ok: true, invoice: stored };
    }),

    listByAccount: databaseErrors(
      "invoices.listByAccount",
      async (accountId: AccountId, page): Promise<Page<InvoiceSummary>> => {
        const limit = Math.min(Math.max(Math.trunc(page.limit) || 1, 1), MAX_PAGE);
        const after = page.after === undefined ? undefined : decodeCursor(page.after);
        const rows = db
          .select()
          .from(invoices)
          .where(
            and(
              eq(invoices.accountId, accountId),
              after === undefined
                ? undefined
                : sql`(${invoices.createdAt}, ${invoices.id}) < (${after.at}, ${after.id})`,
            ),
          )
          .orderBy(desc(invoices.createdAt), desc(invoices.id))
          .limit(limit + 1)
          .all();
        const items = rows.slice(0, limit);
        const last = items.at(-1);
        return {
          items: items.map(toSummary),
          next: rows.length > limit && last !== undefined ? encodeCursor(last) : undefined,
        };
      },
    ),
  };
}
