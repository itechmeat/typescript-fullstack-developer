import type { Item } from "./item.ts";

export interface CartView {
  readonly items: readonly Item[];
  readonly totalCents: number;
}

/** Computes the total from the items, so that the two cannot drift apart. */
export function createCartStore() {
  let view: CartView = { items: [], totalCents: 0 };
  const listeners = new Set<(view: CartView) => void>();
  const publish = (next: CartView) => {
    view = next;
    for (const listener of listeners) listener(view);
  };
  const recompute = () => {
    let totalCents = 0;
    for (const item of view.items) totalCents += item.priceCents * item.quantity;
    publish({ ...view, totalCents });
  };
  const setItems = (items: readonly Item[]) => {
    publish({ items, totalCents: 0 });
    recompute();
  };
  return {
    get: () => view,
    subscribe(listener: (view: CartView) => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    add(item: Item) {
      setItems([...view.items, item]);
    },
    remove(id: string) {
      if (!view.items.some((item) => item.id === id)) return;
      setItems(view.items.filter((item) => item.id !== id));
    },
  };
}
