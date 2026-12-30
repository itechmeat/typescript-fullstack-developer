import { asc, eq } from "drizzle-orm";

import type { Member } from "../../shared/types.ts";
import type { Db } from "../db/client.ts";
import { members } from "../db/schema.ts";

export function listMembers(db: Db, orgId: string): Member[] {
  return db
    .select({ id: members.id, name: members.name, email: members.email, role: members.role })
    .from(members)
    .where(eq(members.orgId, orgId))
    .orderBy(asc(members.name))
    .all();
}
