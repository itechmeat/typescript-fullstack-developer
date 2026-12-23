import { Hono } from "hono";

import { mayDelete, type User } from "./policy.ts";

export interface Session {
  readonly user: User;
  readonly session: { readonly id: string; readonly createdAt: Date };
}

interface Dependencies {
  readonly sessionOf: (headers: Headers) => Promise<Session | null>;
  readonly remove: (kind: "document" | "folder", id: string) => Promise<void>;
}

export const documentRoutes = ({ sessionOf, remove }: Dependencies) =>
  new Hono()
    .delete("/documents/:id", async (c) => {
      const found = await sessionOf(c.req.raw.headers);
      if (found === null) return c.json({ error: "sign in" }, 401);
      if (!mayDelete(found.user)) return c.json({ error: "not allowed" }, 403);
      await remove("document", c.req.param("id"));
      return c.body(null, 204);
    })
    .delete("/folders/:id", async (c) => {
      const found = await sessionOf(c.req.raw.headers);
      if (found === null) return c.json({ error: "sign in" }, 401);
      if (!mayDelete(found.user)) return c.json({ error: "not allowed" }, 403);
      await remove("folder", c.req.param("id"));
      return c.body(null, 204);
    });
