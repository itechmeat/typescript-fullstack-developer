import { and, desc, eq, sql } from "drizzle-orm";

import type { Activity } from "../../shared/types.ts";
import type { Db } from "../db/client.ts";
import { activity } from "../db/schema.ts";

export function record(db: Db, orgId: string, text: string): void {
  db.insert(activity).values({ id: crypto.randomUUID(), orgId, text, at: new Date() }).run();
}

const PAGE = 50;

/** The place of an entry in the list: its time and its id, because many entries can have the same time. */
export interface Place {
  at: Date;
  id: string;
}

export function page(db: Db, orgId: string, after?: Place) {
  const own = eq(activity.orgId, orgId);
  const older =
    after && sql`(${activity.at}, ${activity.id}) < (${after.at.getTime()}, ${after.id})`;
  const rows = db
    .select()
    .from(activity)
    .where(and(own, older))
    .orderBy(desc(activity.at), desc(activity.id))
    .limit(PAGE + 1)
    .all();
  const shown = rows.slice(0, PAGE);
  return {
    items: shown.map(({ id, text, at }) => ({ id, text, at: at.toISOString() })),
    last: rows.length > PAGE ? shown.at(-1) : undefined,
  };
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
