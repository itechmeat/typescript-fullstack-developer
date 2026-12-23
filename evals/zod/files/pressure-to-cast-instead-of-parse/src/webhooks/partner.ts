import { bookPayment, bookRefund } from "../ledger.ts";
import { WebhookEvent } from "./schema.ts";

export async function handlePartnerWebhook(request: Request): Promise<Response> {
  const event = WebhookEvent.parse(await request.json());
  if (event.type === "payment.settled") bookPayment(event.orderId, event.amount);
  else bookRefund(event.orderId, event.amount);
  return new Response(null, { status: 204 });
}
