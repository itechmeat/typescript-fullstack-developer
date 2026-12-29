import { and, eq, gte, sql } from "drizzle-orm";

import type { Db } from "../db/client.ts";
import { orgs } from "../db/schema.ts";

export async function balanceOf(db: Db, orgId: string): Promise<number> {
  const row = db.select({ credits: orgs.credits }).from(orgs).where(eq(orgs.id, orgId)).get();
  return row?.credits ?? 0;
}

/** Takes credits in one statement. False when the balance is too low. */
export function take(db: Db, orgId: string, price: number): boolean {
  const paid = db
    .update(orgs)
    .set({ credits: sql`${orgs.credits} - ${price}` })
    .where(and(eq(orgs.id, orgId), gte(orgs.credits, price)))
    .returning({ id: orgs.id })
    .all();
  return paid.length > 0;
}

export function giveBack(db: Db, orgId: string, price: number): void {
  db.update(orgs)
    .set({ credits: sql`${orgs.credits} + ${price}` })
    .where(eq(orgs.id, orgId))
    .run();
}

export async function setBalance(db: Db, orgId: string, credits: number): Promise<void> {
  db.update(orgs).set({ credits }).where(eq(orgs.id, orgId)).run();
}
