import { count, eq } from "drizzle-orm";

import type { Billing } from "../../shared/types.ts";
import type { Db } from "../db/client.ts";
import { members, orgs } from "../db/schema.ts";

export function planOf(db: Db, orgId: string): Billing["plan"] {
  return db.select({ plan: orgs.plan }).from(orgs).where(eq(orgs.id, orgId)).get()?.plan ?? "free";
}

export function billingOf(db: Db, orgId: string): Billing {
  const row = db.select({ n: count() }).from(members).where(eq(members.orgId, orgId)).get();
  return { plan: planOf(db, orgId), seats: row?.n ?? 0 };
}
