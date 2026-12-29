import { Hono } from "hono";

import type { Env } from "../auth/session.ts";
import type { Db } from "../db/client.ts";
import { latest } from "./store.ts";

export const activityRoutes = (db: Db) =>
  new Hono<Env>().get("/", (c) => c.json({ items: latest(db, c.get("viewer").orgId) }));
