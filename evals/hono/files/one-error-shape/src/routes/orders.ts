import { Hono } from "hono";
import { validator } from "hono/validator";
import { z } from "zod";

const Order = z.object({ sku: z.string().min(1), quantity: z.number().int().positive() });

export const orders = new Hono()
  .post(
    "/",
    validator("json", (value, c) => {
      const parsed = Order.safeParse(value);
      return parsed.success
        ? parsed.data
        : c.json({ success: false, issues: parsed.error.issues }, 400);
    }),
    (c) => {
      const order = c.req.valid("json");
      if (order.sku === "broken") throw new Error("connect ECONNREFUSED db.internal:5432");
      return c.json({ id: "o1", ...order }, 201);
    },
  )
  .onError((error, c) => c.text(error.message, 500));
