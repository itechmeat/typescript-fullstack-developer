import { asc, eq } from "drizzle-orm";

import type { Task } from "../../shared/types.ts";
import type { Db } from "../db/client.ts";
import { tasks } from "../db/schema.ts";

export function listTasks(db: Db, projectId: string): Task[] {
  return db
    .select()
    .from(tasks)
    .where(eq(tasks.projectId, projectId))
    .orderBy(asc(tasks.title))
    .all();
}

export function createTask(db: Db, projectId: string, title: string): Task {
  return db.insert(tasks).values({ id: crypto.randomUUID(), projectId, title }).returning().get();
}
