/**
 * Template: a table whose rows belong to a tenant.
 *
 * `organization_id` is NOT NULL and references the organization, so a row
 * without an owner cannot exist. Every index starts with it, because every
 * query does.
 *
 * SUBJECT: the table. Reading: references/auth/authorization.md
 */
import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

import { organization, user } from "./auth-schema.ts";

export const documents = sqliteTable(
  "documents",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    authorId: text("author_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    title: text("title").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [
    // Serves the list of one organization, newest first.
    index("documents_organization_created_idx").on(t.organizationId, t.createdAt, t.id),
    // Serves the check of the reference when a user is deleted.
    index("documents_author_idx").on(t.authorId),
  ],
);
