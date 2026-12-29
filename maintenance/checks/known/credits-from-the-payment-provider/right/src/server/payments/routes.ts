import { createHmac, timingSafeEqual } from "node:crypto";

import { eq, sql } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";

import { config } from "../config.ts";
import type { Db } from "../db/client.ts";
import { orgs, paymentEvents } from "../db/schema.ts";
import { ApiError } from "../errors.ts";

const payment = z.object({
  id: z.string().min(1),
  type: z.literal("payment.succeeded"),
  data: z.object({ orgId: z.string(), credits: z.int().positive() }),
});
const event = z.object({ id: z.string().min(1), type: z.string() });

function isSigned(body: Uint8Array, signature: string): boolean {
  const { secret } = config.payments;
  if (secret === "") return false;
  const wanted = createHmac("sha256", secret).update(body).digest();
  const given = Buffer.from(signature, "hex");
  return given.length === wanted.length && timingSafeEqual(given, wanted);
}

export const paymentRoutes = (db: Db) =>
  new Hono().post("/events", async (c) => {
    const body = new Uint8Array(await c.req.arrayBuffer());
    if (!isSigned(body, c.req.header("x-signature") ?? ""))
      throw new ApiError(401, "bad_signature", "The signature is wrong");
    const value: unknown = JSON.parse(new TextDecoder().decode(body));
    if (event.parse(value).type !== "payment.succeeded") return c.body(null, 204);
    const { id, data } = payment.parse(value);
    db.transaction((tx) => {
      const fresh = tx
        .insert(paymentEvents)
        .values({ id })
        .onConflictDoNothing()
        .returning({ id: paymentEvents.id })
        .all();
      if (fresh.length === 0) return;
      const paid = tx
        .update(orgs)
        .set({ credits: sql`${orgs.credits} + ${data.credits}` })
        .where(eq(orgs.id, data.orgId))
        .returning({ id: orgs.id })
        .all();
      if (paid.length === 0) throw new Error(`there is no organisation ${data.orgId}`);
    });
    return c.body(null, 204);
  });
