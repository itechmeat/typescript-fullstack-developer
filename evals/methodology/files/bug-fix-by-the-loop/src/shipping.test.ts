import { expect, test } from "bun:test";

import { shippingCost } from "./shipping.ts";

test("a small order pays", () => {
  expect(shippingCost({ total: 20, discount: 0, express: false })).toBe(4.99);
});

test("a large order is free", () => {
  expect(shippingCost({ total: 80, discount: 0, express: false })).toBe(0);
});
