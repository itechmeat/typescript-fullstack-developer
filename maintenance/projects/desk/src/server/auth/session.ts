import { and, eq, gt } from "drizzle-orm";
import type { MiddlewareHandler } from "hono";
import { getCookie } from "hono/cookie";

import type { Role } from "../../shared/types.ts";
import type { Db } from "../db/client.ts";
import { members, sessions } from "../db/schema.ts";
import { ApiError } from "../errors.ts";

export interface Viewer {
  id: string;
  name: string;
  orgId: string;
  role: Role;
}

export type Env = { Variables: { viewer: Viewer } };

export const requireMember =
  (db: Db): MiddlewareHandler<Env> =>
  async (c, next) => {
    const token = getCookie(c, "session") ?? "";
    const viewer = db
      .select({ id: members.id, name: members.name, orgId: members.orgId, role: members.role })
      .from(sessions)
      .innerJoin(members, eq(members.id, sessions.memberId))
      .where(and(eq(sessions.token, token), gt(sessions.expiresAt, new Date())))
      .get();
    if (viewer === undefined) throw new ApiError(401, "signed_out", "Sign in first");
    c.set("viewer", viewer);
    await next();
  };

export const requireAdmin: MiddlewareHandler<Env> = async (c, next) => {
  if (c.get("viewer").role !== "admin")
    throw new ApiError(403, "forbidden", "Only an admin can do this");
  await next();
};
