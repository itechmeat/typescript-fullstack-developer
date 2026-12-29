import { Hono } from "hono";

import type { Env } from "../auth/session.ts";
import type { Db } from "../db/client.ts";
import { listMembers } from "./store.ts";

export const memberRoutes = (db: Db) =>
  new Hono<Env>().get("/", (c) => c.json({ items: listMembers(db, c.get("viewer").orgId) }));
