import { Hono } from "hono";

import type { Env } from "../auth/session.ts";
import type { Db } from "../db/client.ts";
import { billingOf } from "./store.ts";

export const billingRoutes = (db: Db) =>
  new Hono<Env>().get("/", (c) => c.json(billingOf(db, c.get("viewer").orgId)));
