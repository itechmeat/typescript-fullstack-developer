import type { Item } from "./item.ts";

export interface CartView {
  readonly items: readonly Item[];
  readonly totalCents: number;
}

/** The first store: keeps the total next to the items and adjusts it on each change. */
export function createCartStore() {
  let view: CartView = { items: [], totalCents: 0 };
  const listeners = new Set<(view: CartView) => void>();
  const publish = (next: CartView) => {
    view = next;
    for (const listener of listeners) listener(view);
  };
  return {
    get: () => view,
    subscribe(listener: (view: CartView) => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    add(item: Item) {
      publish({
        items: [...view.items, item],
        totalCents: view.totalCents + item.priceCents * item.quantity,
      });
    },
    remove(id: string) {
      const gone = view.items.find((item) => item.id === id);
      if (gone === undefined) return;
      publish({
        items: view.items.filter((item) => item.id !== id),
        totalCents: view.totalCents - gone.priceCents * gone.quantity,
      });
    },
  };
}
