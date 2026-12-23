import { PaymentError } from "./errors.ts";
import { log } from "./log.ts";
import { charge, type Send } from "./payment-client.ts";

export async function payOrder(send: Send, orderId: string, cents: number): Promise<string> {
  try {
    return await charge(send, orderId, cents);
  } catch (error) {
    log.error("payment failed", { orderId, error: (error as Error).message });
    throw new PaymentError(`could not pay ${orderId}`);
  }
}
