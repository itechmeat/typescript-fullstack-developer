/**
 * Template: reads what a user belongs to, for the policy.
 *
 * It runs on every request. The session holds `activeOrganizationId`, but
 * that is a choice of the page, not a right: it stays in the session after
 * the user was removed from the organization. The row in `member` is gone at
 * once, so the next request is refused.
 *
 * The library stores several roles of one member as "admin,member". A role
 * this application does not know gives no rights.
 *
 * The assurance comes from the row of the session, which only the server
 * writes. A row without it (an older session) counts as one factor.
 *
 * SUBJECT: nothing, unless the project keeps its own memberships.
 * Reading: references/auth/authorization.md
 */
import { eq } from "drizzle-orm";

import { member } from "./db/auth-schema.ts";
import type { Db } from "./db/db.ts";
import { type Actor, type Role, ROLES } from "./policy.ts";
import { isTwoFactor } from "./session-guards.ts";

const isRole = (value: string): value is Role => ROLES.some((role) => role === value);

export function loadActor(
  db: Db,
  session: { readonly userId: string; readonly assurance?: string | null | undefined },
): Actor {
  const { userId, assurance } = session;
  const rows = db
    .select({ organizationId: member.organizationId, role: member.role })
    .from(member)
    .where(eq(member.userId, userId))
    .all();
  return {
    userId,
    assurance: isTwoFactor(assurance) ? "two-factor" : "one-factor",
    memberships: rows.map((row) => ({
      organizationId: row.organizationId,
      roles: row.role.split(",").filter(isRole),
    })),
  };
}
