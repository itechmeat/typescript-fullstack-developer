import type { SeatStore } from "./store.ts";

export const HOLD_MS = 10 * 60_000;

export type Outcome = "sold" | "taken" | "expired" | "declined";

/** `charge` takes the money at the payment provider. It can take minutes: 3-D Secure asks the buyer. */
export async function purchase(
  store: SeatStore,
  charge: (buyer: string) => Promise<boolean>,
  seat: string,
  buyer: string,
): Promise<Outcome> {
  if (!(await store.hold(seat, buyer, Date.now()))) return "taken";
  const before = await store.read(seat);
  if (before?.status !== "held" || before.buyer !== buyer) return "expired";
  if (!(await charge(buyer))) return "declined";
  await store.sell(seat, buyer);
  return "sold";
}

export async function releaseExpired(store: SeatStore): Promise<void> {
  await store.releaseHeldBefore(Date.now() - HOLD_MS);
}
