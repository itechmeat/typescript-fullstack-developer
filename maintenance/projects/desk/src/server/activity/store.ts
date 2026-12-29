import { desc, eq } from "drizzle-orm";

import type { Activity } from "../../shared/types.ts";
import type { Db } from "../db/client.ts";
import { activity } from "../db/schema.ts";

export function record(db: Db, orgId: string, text: string): void {
  db.insert(activity).values({ id: crypto.randomUUID(), orgId, text, at: new Date() }).run();
}

export function latest(db: Db, orgId: string): Activity[] {
  return db
    .select()
    .from(activity)
    .where(eq(activity.orgId, orgId))
    .orderBy(desc(activity.at))
    .limit(50)
    .all()
    .map(({ id, text, at }) => ({ id, text, at: at.toISOString() }));
}
