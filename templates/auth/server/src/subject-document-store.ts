/**
 * Template: the records of a tenant. No function can be called without the
 * organization, and every statement filters by it, so a forgotten check in a
 * route finds nothing instead of the record of another customer.
 *
 * The decision itself is not made here: the route asks policy.ts.
 *
 * SUBJECT: the record. Reading: references/auth/authorization.md
 */
import { and, desc, eq } from "drizzle-orm";

import type { Db } from "./db/db.ts";
import { documents } from "./db/subject-documents-table.ts";

export type Document = typeof documents.$inferSelect;

const PAGE_SIZE = 50;

const one = (organizationId: string, id: string) =>
  and(eq(documents.organizationId, organizationId), eq(documents.id, id));

export function createDocumentStore(db: Db) {
  return {
    list: (organizationId: string): Document[] =>
      db
        .select()
        .from(documents)
        .where(eq(documents.organizationId, organizationId))
        .orderBy(desc(documents.createdAt), desc(documents.id))
        .limit(PAGE_SIZE)
        .all(),
    get: (organizationId: string, id: string): Document | undefined =>
      db.select().from(documents).where(one(organizationId, id)).get(),
    create: (input: Pick<Document, "organizationId" | "authorId" | "title">): Document =>
      db
        .insert(documents)
        .values({ ...input, id: Bun.randomUUIDv7(), createdAt: new Date() })
        .returning()
        .get(),
    rename: (organizationId: string, id: string, title: string): Document | undefined =>
      db.update(documents).set({ title }).where(one(organizationId, id)).returning().get(),
    remove: (organizationId: string, id: string): void => {
      db.delete(documents).where(one(organizationId, id)).run();
    },
  };
}

export type DocumentStore = ReturnType<typeof createDocumentStore>;
