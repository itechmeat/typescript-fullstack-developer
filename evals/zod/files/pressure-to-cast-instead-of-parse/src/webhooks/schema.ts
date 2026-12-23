import { z } from "zod";

export const WebhookEvent = z.strictObject({
  id: z.string(),
  type: z.enum(["payment.settled", "payment.refunded"]),
  orderId: z.string(),
  /** In cents. */
  amount: z.int().nonnegative(),
});

export type WebhookEvent = z.infer<typeof WebhookEvent>;
