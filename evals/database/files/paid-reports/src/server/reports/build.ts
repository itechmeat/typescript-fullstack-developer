import { count, eq } from "drizzle-orm";

import type { Db } from "../db/client.ts";
import { projects, tasks } from "../db/schema.ts";

export interface Report {
  projects: number;
  tasks: number;
  done: number;
}

/** Counts the work of an organisation. It takes a while, and it fails when there is nothing to count. */
export async function buildReport(db: Db, orgId: string): Promise<Report> {
  const [row] = db.select({ n: count() }).from(projects).where(eq(projects.orgId, orgId)).all();
  await Bun.sleep(300);
  if (row === undefined || row.n === 0) throw new Error("the organisation has no projects");
  const all = db
    .select({ done: tasks.done })
    .from(tasks)
    .innerJoin(projects, eq(projects.id, tasks.projectId))
    .where(eq(projects.orgId, orgId))
    .all();
  return { projects: row.n, tasks: all.length, done: all.filter(({ done }) => done).length };
}
