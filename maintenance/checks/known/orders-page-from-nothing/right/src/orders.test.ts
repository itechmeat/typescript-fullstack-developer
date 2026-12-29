import { expect, test } from "bun:test";

import { amount } from "./orders.ts";

test("cents become euro", () => {
  expect(amount(123_456)).toBe("€1,234.56");
});
