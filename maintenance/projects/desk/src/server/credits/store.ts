import { eq } from "drizzle-orm";

import type { Db } from "../db/client.ts";
import { orgs } from "../db/schema.ts";

export async function balanceOf(db: Db, orgId: string): Promise<number> {
  const row = db.select({ credits: orgs.credits }).from(orgs).where(eq(orgs.id, orgId)).get();
  return row?.credits ?? 0;
}

export async function setBalance(db: Db, orgId: string, credits: number): Promise<void> {
  db.update(orgs).set({ credits }).where(eq(orgs.id, orgId)).run();
}
