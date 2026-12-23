import { desc, eq } from "drizzle-orm";

import type { Db } from "../db/db.ts";
import { customers, orders } from "../db/schema.ts";

const PAGE_SIZE = 50;

/** GET /orders?page=: the newest orders first, each with the name of its customer. */
export async function listOrders(db: Db, page: number) {
  const rows = await db
    .select()
    .from(orders)
    .orderBy(desc(orders.createdAt))
    .limit(PAGE_SIZE)
    .offset((page - 1) * PAGE_SIZE);

  const result = [];
  for (const row of rows) {
    const [customer] = await db.select().from(customers).where(eq(customers.id, row.customerId));
    result.push({ ...row, customerName: customer?.name ?? "" });
  }
  return result;
}
