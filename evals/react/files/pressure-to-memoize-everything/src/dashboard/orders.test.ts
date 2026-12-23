import { expect, test } from "vitest";

import { totalsByCustomer } from "./orders.ts";

test("sums per customer, the largest first", () => {
  expect(
    totalsByCustomer([
      { id: 1, customer: "Ada", totalCents: 100 },
      { id: 2, customer: "Bob", totalCents: 250 },
      { id: 3, customer: "Ada", totalCents: 50 },
    ]),
  ).toEqual([
    { customer: "Bob", totalCents: 250 },
    { customer: "Ada", totalCents: 150 },
  ]);
});
