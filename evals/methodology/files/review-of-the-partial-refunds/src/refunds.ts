export interface Order {
  readonly id: string;
  readonly paid: number;
  readonly refunds: readonly number[];
}

export type Refunded =
  | { readonly ok: true; readonly order: Order }
  | { readonly ok: false; readonly reason: "amount" | "too-much" };

/** Refunds `cents` of the order. */
export function refund(order: Order, cents: number): Refunded {
  if (!Number.isInteger(cents) || cents <= 0) return { ok: false, reason: "amount" };
  if (cents > order.paid) return { ok: false, reason: "too-much" };
  return { ok: true, order: { ...order, refunds: [...order.refunds, cents] } };
}
