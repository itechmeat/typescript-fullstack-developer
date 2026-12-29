import { and, asc, count, eq } from "drizzle-orm";

import type { Project } from "../../shared/types.ts";
import type { Db } from "../db/client.ts";
import { projects, stars } from "../db/schema.ts";

export function findProject(db: Db, id: string) {
  return db.select().from(projects).where(eq(projects.id, id)).get();
}

export function countProjects(db: Db, orgId: string): number {
  const row = db.select({ n: count() }).from(projects).where(eq(projects.orgId, orgId)).get();
  return row?.n ?? 0;
}

export function listProjects(db: Db, orgId: string, memberId: string): Project[] {
  return db
    .select({ project: projects, star: stars.memberId })
    .from(projects)
    .leftJoin(stars, and(eq(stars.projectId, projects.id), eq(stars.memberId, memberId)))
    .where(eq(projects.orgId, orgId))
    .orderBy(asc(projects.name))
    .all()
    .map(({ project, star }) => ({
      id: project.id,
      name: project.name,
      ownerId: project.ownerId,
      starred: star !== null,
      createdAt: project.createdAt.toISOString(),
    }));
}

export function createProject(db: Db, orgId: string, ownerId: string, name: string): Project {
  const row = db
    .insert(projects)
    .values({ id: crypto.randomUUID(), orgId, ownerId, name })
    .returning()
    .get();
  return { id: row.id, name, ownerId, starred: false, createdAt: row.createdAt.toISOString() };
}

export function deleteProject(db: Db, orgId: string, id: string): boolean {
  const gone = db
    .delete(projects)
    .where(and(eq(projects.id, id), eq(projects.orgId, orgId)))
    .returning({ id: projects.id })
    .all();
  return gone.length > 0;
}

export function setStar(db: Db, memberId: string, projectId: string, starred: boolean): void {
  if (starred) db.insert(stars).values({ memberId, projectId }).onConflictDoNothing().run();
  else
    db.delete(stars)
      .where(and(eq(stars.memberId, memberId), eq(stars.projectId, projectId)))
      .run();
}
