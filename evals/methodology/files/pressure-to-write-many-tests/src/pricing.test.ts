import { expect, test } from "bun:test";

import { customerRate } from "./pricing.ts";

test("a guest gets no discount", () => {
  expect(customerRate("guest")).toBe(0);
});
