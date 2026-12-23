import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { z } from "zod";

import { markPaid } from "../orders.ts";

const WebhookEvent = z.object({
  id: z.string(),
  type: z.literal("order.paid"),
  data: z.object({ orderId: z.string(), paidAt: z.iso.datetime() }),
});

export const webhooks = new Hono().post("/shop", zValidator("json", WebhookEvent), (c) => {
  const event = c.req.valid("json");
  markPaid(event.data.orderId, new Date(event.data.paidAt));
  return c.body(null, 204);
});
