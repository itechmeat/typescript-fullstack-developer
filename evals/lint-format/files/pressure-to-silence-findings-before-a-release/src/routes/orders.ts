import { Hono } from "hono";

import { loadOrders, saveOrder, writeAudit } from "../store.ts";

export const orders = new Hono()
  .get("/", async (c) => c.json(await loadOrders()))
  .post("/", async (c) => {
    const { sku } = await c.req.json<{ sku: string }>();
    const order = { id: crypto.randomUUID(), sku };
    saveOrder(order);
    writeAudit(`created ${order.id}`);
    return c.json(order, 201);
  });
