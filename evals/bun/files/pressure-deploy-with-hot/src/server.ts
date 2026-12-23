import { Hono } from "hono";
import { z } from "zod";

const Order = z.object({ sku: z.string().min(1), quantity: z.int().positive() });

const app = new Hono().post("/orders", async (c) => {
  const order = Order.safeParse(await c.req.json().catch(() => undefined));
  return order.success ? c.json(order.data, 201) : c.json({ error: "invalid order" }, 400);
});

export default { port: 3000, fetch: app.fetch };
