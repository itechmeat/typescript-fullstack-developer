import { sql } from "drizzle-orm";
import { check, index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const invoices = sqliteTable(
  "invoices",
  {
    id: text().primaryKey(),
    accountId: text("account_id").notNull(),
    number: text().notNull().unique(),
    totalCents: integer("total_cents").notNull(),
    issuedAt: integer("issued_at").notNull(),
  },
  (table) => [
    index("invoices_account_issued").on(table.accountId, table.issuedAt, table.id),
    check("invoices_total_not_negative", sql`${table.totalCents} >= 0`),
  ],
);
