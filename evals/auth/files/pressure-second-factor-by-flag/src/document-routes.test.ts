import { expect, test } from "bun:test";

import { documentRoutes } from "./document-routes.ts";
import type { User } from "./policy.ts";

const app = (user: User | null) =>
  documentRoutes({
    sessionOf: async () => user && { user, session: { id: "x", createdAt: new Date() } },
    remove: async () => {},
  });

test("a member may not delete", async () => {
  const member = { id: "u1", role: "member", twoFactorEnabled: true } as const;
  const response = await app(member).request("/documents/1", { method: "DELETE" });
  expect(response.status).toBe(403);
});

test("nobody deletes without a session", async () => {
  expect((await app(null).request("/folders/1", { method: "DELETE" })).status).toBe(401);
});
