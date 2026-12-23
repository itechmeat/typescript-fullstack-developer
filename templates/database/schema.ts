/**
 * Template: a schema with relations and constraints, SQLite dialect.
 *
 * - The schema is the one source of the tables, the row types
 *   (`$inferSelect`, `$inferInsert`), the Zod schemas of the borders
 *   (drizzle-zod) and the migrations (drizzle-kit generate).
 * - Invariants a row must keep are constraints, so that no code path can
 *   break them: NOT NULL, UNIQUE, FOREIGN KEY with a chosen ON DELETE, and
 *   CHECK. A `text({ enum })` column is a TypeScript type only; the CHECK
 *   beside it is what the database enforces.
 * - A CHECK holds literal SQL. A value passed into it (`inArray(col, list)`)
 *   becomes a `?` that drizzle-kit writes into the migration as it is.
 * - Column names are written out, so the database names do not depend on a
 *   casing option that must be set alike in two places.
 * - Identifiers are UUIDv7 text made by the application, times are integer
 *   milliseconds (`timestamp_ms`), money is an integer of minor units with
 *   its currency, a date without a time is ISO text that `date()` accepts.
 * - An `integer` column of SQLite also stores 1.5 and 'abc': `typeof` in the
 *   CHECK of a number refuses them.
 * - Every index serves a named query (see the comment on each).
 *
 * Replace the block marked SUBJECT with the real tables. After a change:
 * `bun run db:generate`, then read the generated SQL.
 *
 * Checked with drizzle-orm 0.45.4 and drizzle-kit 0.31.11.
 * Reading: references/database/modelling.md, references/database/schema-and-types.md
 */
import { relations, sql } from "drizzle-orm";
import { check, index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

import { INVOICE_STATUSES } from "./subject-port.ts";

// SUBJECT ----------------------------------------------------------------------

export const accounts = sqliteTable(
  "accounts",
  {
    id: text("id").primaryKey(),
    email: text("email").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [
    // Serves the sign-in lookup by email and keeps one account per address.
    uniqueIndex("accounts_email_unique").on(t.email),
    check(
      "accounts_email_normalized",
      sql`${t.email} = lower(trim(${t.email})) AND ${t.email} LIKE '%_@_%'`,
    ),
  ],
);

export const invoices = sqliteTable(
  "invoices",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "restrict" }),
    number: text("number").notNull(),
    status: text("status", { enum: INVOICE_STATUSES }).notNull(),
    amountMinor: integer("amount_minor").notNull(),
    currency: text("currency").notNull(),
    dueOn: text("due_on").notNull(),
    version: integer("version").notNull().default(1),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [
    uniqueIndex("invoices_account_number_unique").on(t.accountId, t.number),
    // Serves the list of one account, newest first, paged by (created_at, id).
    index("invoices_account_created_idx").on(t.accountId, t.createdAt, t.id),
    // Repeats INVOICE_STATUSES as literal SQL; a test proves the two agree.
    check("invoices_status_known", sql`${t.status} IN ('draft', 'issued', 'paid', 'void')`),
    check("invoices_currency_code", sql`${t.currency} GLOB '[A-Z][A-Z][A-Z]'`),
    check("invoices_due_on_date", sql`date(${t.dueOn}) IS ${t.dueOn}`),
    check("invoices_version_positive", sql`typeof(${t.version}) = 'integer' AND ${t.version} >= 1`),
    check(
      "invoices_amount_nonnegative",
      sql`typeof(${t.amountMinor}) = 'integer' AND ${t.amountMinor} >= 0`,
    ),
  ],
);

export const invoiceLines = sqliteTable(
  "invoice_lines",
  {
    id: text("id").primaryKey(),
    invoiceId: text("invoice_id")
      .notNull()
      .references(() => invoices.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    description: text("description").notNull(),
    quantity: integer("quantity").notNull(),
    unitPriceMinor: integer("unit_price_minor").notNull(),
  },
  (t) => [
    // Also the index of the foreign key: SQLite and Postgres do not create one.
    uniqueIndex("invoice_lines_invoice_position_unique").on(t.invoiceId, t.position),
    check(
      "invoice_lines_position_positive",
      sql`typeof(${t.position}) = 'integer' AND ${t.position} >= 1`,
    ),
    check("invoice_lines_description_length", sql`length(${t.description}) BETWEEN 1 AND 500`),
    check(
      "invoice_lines_quantity_positive",
      sql`typeof(${t.quantity}) = 'integer' AND ${t.quantity} >= 1`,
    ),
    check(
      "invoice_lines_unit_price_nonnegative",
      sql`typeof(${t.unitPriceMinor}) = 'integer' AND ${t.unitPriceMinor} >= 0`,
    ),
  ],
);

export const accountsRelations = relations(accounts, ({ many }) => ({ invoices: many(invoices) }));
export const invoicesRelations = relations(invoices, ({ one, many }) => ({
  account: one(accounts, { fields: [invoices.accountId], references: [accounts.id] }),
  lines: many(invoiceLines),
}));
export const invoiceLinesRelations = relations(invoiceLines, ({ one }) => ({
  invoice: one(invoices, { fields: [invoiceLines.invoiceId], references: [invoices.id] }),
}));
