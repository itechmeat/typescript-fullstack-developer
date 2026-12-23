import { expect, test } from "bun:test";

import { placeOrder } from "./order.ts";

test("the total is the sum of the lines", () => {
  const order = placeOrder("o1", [
    { sku: "tea", unitCents: 450, quantity: 2 },
    { sku: "cup", unitCents: 999, quantity: 1 },
  ]);
  expect(order.totalCents).toBe(1899);
});

test("an order without a line is refused", () => {
  expect(() => placeOrder("o1", [])).toThrow("an order needs a line");
});
