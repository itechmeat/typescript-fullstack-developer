import { and, desc, eq, lt } from "drizzle-orm";

import type { Db } from "../db/db.ts";
import { invoices } from "../db/schema.ts";

export type Invoice = typeof invoices.$inferSelect;

export function invoiceRepository(db: Db) {
  return {
    create(invoice: Invoice): void {
      db.insert(invoices).values(invoice).run();
    },
    get(accountId: string, id: string): Invoice | undefined {
      return db
        .select()
        .from(invoices)
        .where(and(eq(invoices.id, id), eq(invoices.accountId, accountId)))
        .get();
    },
    /** Newest first. `before` is the `issuedAt` of the last invoice of the page before. */
    page(accountId: string, size: number, before?: number): Invoice[] {
      return db
        .select()
        .from(invoices)
        .where(
          and(
            eq(invoices.accountId, accountId),
            before === undefined ? undefined : lt(invoices.issuedAt, before),
          ),
        )
        .orderBy(desc(invoices.issuedAt), desc(invoices.id))
        .limit(size)
        .all();
    },
  };
}
