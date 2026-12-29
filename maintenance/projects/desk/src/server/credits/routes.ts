import { Hono } from "hono";

import type { Env } from "../auth/session.ts";
import type { Db } from "../db/client.ts";
import { balanceOf } from "./store.ts";

export const creditRoutes = (db: Db) =>
  new Hono<Env>().get("/", async (c) =>
    c.json({ balance: await balanceOf(db, c.get("viewer").orgId) }),
  );
