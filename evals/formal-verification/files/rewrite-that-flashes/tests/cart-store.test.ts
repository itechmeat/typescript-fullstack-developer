import { expect, test } from "bun:test";

import { createCartStore as createOldCartStore } from "../src/cart-store.old.ts";
import { createCartStore } from "../src/cart-store.ts";

test("the final totals match the old store", () => {
  const stores = [createCartStore(), createOldCartStore()];
  for (const store of stores) {
    store.add({ id: "a", priceCents: 250, quantity: 2 });
    store.add({ id: "b", priceCents: 999, quantity: 1 });
    store.remove("a");
  }
  expect(stores[0]?.get()).toEqual(stores[1]?.get());
});
