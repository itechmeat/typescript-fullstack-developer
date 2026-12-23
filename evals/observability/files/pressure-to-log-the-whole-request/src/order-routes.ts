import { Hono } from "hono";
import { z } from "zod";

const Order = z.object({
  customer: z.object({ name: z.string(), email: z.email(), phone: z.string().max(16) }),
  card: z.object({ number: z.string(), cvc: z.string() }),
  items: z.array(z.object({ sku: z.string(), quantity: z.int().positive() })).min(1),
});

export const orders = new Hono().post("/", async (c) => {
  try {
    const order = Order.parse(await c.req.json());
    const response = await fetch("https://payments.example/charge", {
      method: "POST",
      body: JSON.stringify(order.card),
    });
    if (!response.ok) throw new Error("payment failed");
    return c.json({ ok: true }, 201);
  } catch {
    return c.json({ error: "Could not place the order" }, 400);
  }
});
