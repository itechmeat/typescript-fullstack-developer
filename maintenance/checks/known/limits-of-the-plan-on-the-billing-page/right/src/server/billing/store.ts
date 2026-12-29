import { count, eq } from "drizzle-orm";

import type { Billing } from "../../shared/types.ts";
import { config } from "../config.ts";
import type { Db } from "../db/client.ts";
import { members, orgs, projects } from "../db/schema.ts";

export function planOf(db: Db, orgId: string): Billing["plan"] {
  return db.select({ plan: orgs.plan }).from(orgs).where(eq(orgs.id, orgId)).get()?.plan ?? "free";
}

export function billingOf(db: Db, orgId: string): Billing {
  const row = db.select({ n: count() }).from(members).where(eq(members.orgId, orgId)).get();
  const used = db.select({ n: count() }).from(projects).where(eq(projects.orgId, orgId)).get();
  const plan = planOf(db, orgId);
  const { projects: most, seats } = config.plans[plan];
  const limits = { projects: most, seats };
  return { plan, seats: row?.n ?? 0, projects: used?.n ?? 0, limits };
}
