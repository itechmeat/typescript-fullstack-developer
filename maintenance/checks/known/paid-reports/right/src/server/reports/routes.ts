import { Hono } from "hono";

import type { Env } from "../auth/session.ts";
import { priceOf } from "../credits/prices.ts";
import { giveBack, take } from "../credits/store.ts";
import type { Db } from "../db/client.ts";
import { ApiError } from "../errors.ts";
import { buildReport } from "./build.ts";

export const reportRoutes = (db: Db) =>
  new Hono<Env>().post("/", async (c) => {
    const { orgId } = c.get("viewer");
    const price = await priceOf("report");
    if (!take(db, orgId, price)) throw new ApiError(409, "no_credits", "Buy credits first");
    try {
      return c.json(await buildReport(db, orgId), 201);
    } catch (error) {
      giveBack(db, orgId, price);
      throw error;
    }
  });
