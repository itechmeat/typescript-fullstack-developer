import { createCartStore } from "./cart-store.ts";

export const cart = createCartStore();

/** Writes each published total into the badge of the header. */
export function connectBadge(show: (text: string) => void): () => void {
  return cart.subscribe((view) => show(`${(view.totalCents / 100).toFixed(2)} EUR`));
}
