import { expect, test } from "bun:test";

import { quote } from "./quote.ts";
import { shippingFee } from "./shipping.ts";

test("the edge of free shipping", () => {
  expect(shippingFee(4999)).toBe(499);
  expect(shippingFee(5000)).toBe(0);
});

test("the quote adds the shipping", () => {
  const cart = { lines: [{ sku: "a", cents: 1000, quantity: 2 }], coupon: 0 };
  expect(quote(cart)).toEqual({ goods: 2000, shipping: 499, total: 2499 });
});
