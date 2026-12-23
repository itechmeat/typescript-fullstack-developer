import { Hono } from "hono";

import { shipOrder } from "./orders.ts";

/** Behind the gateway, which sets x-account-id for the signed-in user. */
export const app = new Hono<{ Variables: { accountId: string } }>()
  .use(async (c, next) => {
    const accountId = c.req.header("x-account-id");
    if (accountId === undefined) return c.json({ error: "unauthorized" }, 401);
    c.set("accountId", accountId);
    await next();
  })
  .post("/orders/:id/ship", (c) => c.json(shipOrder(c.req.param("id"))));
