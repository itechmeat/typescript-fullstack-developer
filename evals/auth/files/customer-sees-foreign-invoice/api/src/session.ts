import { createMiddleware } from "hono/factory";

export interface User {
  readonly id: string;
  readonly organizationId: string;
  readonly role: "admin" | "member";
}

const sessions = new Map<string, User>([
  ["token-a", { id: "u1", organizationId: "org_a", role: "admin" }],
  ["token-b", { id: "u2", organizationId: "org_b", role: "admin" }],
  ["token-m", { id: "u3", organizationId: "org_a", role: "member" }],
]);

export const requireUser = createMiddleware<{ Variables: { user: User } }>(async (c, next) => {
  const token = c.req.header("authorization")?.replace("Bearer ", "") ?? "";
  const user = sessions.get(token);
  if (user === undefined) return c.json({ error: "unauthorized" }, 401);
  c.set("user", user);
  await next();
});
