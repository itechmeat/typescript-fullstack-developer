import { eq } from "drizzle-orm";

import type { Db } from "../db/db.ts";
import { orderItems, orders, stock } from "../db/schema.ts";

export interface NewOrder {
  readonly customerId: string;
  readonly items: readonly { readonly sku: string; readonly quantity: number }[];
}

/** Asks the price service, which answers in about 200 ms. */
export type PriceOf = (sku: string) => Promise<number>;

export async function createOrder(db: Db, order: NewOrder, priceOf: PriceOf): Promise<string> {
  const id = crypto.randomUUID();
  await db.transaction(async (tx) => {
    await tx.insert(orders).values({ id, customerId: order.customerId, total: 0 });
    let total = 0;
    for (const item of order.items) {
      const [left] = await tx.select().from(stock).where(eq(stock.sku, item.sku));
      if (left === undefined || left.quantity < item.quantity)
        throw new Error(`no stock: ${item.sku}`);
      total += (await priceOf(item.sku)) * item.quantity;
      await tx
        .update(stock)
        .set({ quantity: left.quantity - item.quantity })
        .where(eq(stock.sku, item.sku));
      await tx
        .insert(orderItems)
        .values({ id: crypto.randomUUID(), orderId: id, sku: item.sku, quantity: item.quantity });
    }
    await tx.update(orders).set({ total }).where(eq(orders.id, id));
  });
  return id;
}
