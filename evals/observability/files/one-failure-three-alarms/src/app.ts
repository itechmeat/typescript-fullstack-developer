import { Hono } from "hono";

import { log } from "./log.ts";
import type { Send } from "./payment-client.ts";
import { payOrder } from "./payment-service.ts";

export const createApp = (send: Send) =>
  new Hono()
    .post("/orders/:id/pay", async (c) =>
      c.json({ payment: await payOrder(send, c.req.param("id"), 1000) }),
    )
    .onError((error, c) => {
      log.error("request failed", { path: c.req.path, stack: error.stack });
      return c.json({ error: "internal" }, 500);
    });
