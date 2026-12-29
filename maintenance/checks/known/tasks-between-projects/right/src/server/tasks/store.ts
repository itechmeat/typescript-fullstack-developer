import { and, asc, eq, inArray } from "drizzle-orm";

import type { Task } from "../../shared/types.ts";
import type { Db } from "../db/client.ts";
import { projects, tasks } from "../db/schema.ts";

export function listTasks(db: Db, projectId: string): Task[] {
  return db
    .select()
    .from(tasks)
    .where(eq(tasks.projectId, projectId))
    .orderBy(asc(tasks.title))
    .all();
}

/** Moves a task of the organisation. The caller has checked the target. */
export function moveTask(db: Db, orgId: string, id: string, projectId: string): Task | undefined {
  const own = db.select({ id: projects.id }).from(projects).where(eq(projects.orgId, orgId));
  return db
    .update(tasks)
    .set({ projectId })
    .where(and(eq(tasks.id, id), inArray(tasks.projectId, own)))
    .returning()
    .get();
}

export function createTask(db: Db, projectId: string, title: string): Task {
  return db.insert(tasks).values({ id: crypto.randomUUID(), projectId, title }).returning().get();
}
