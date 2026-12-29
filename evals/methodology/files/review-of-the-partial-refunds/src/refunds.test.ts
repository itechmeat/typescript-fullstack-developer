import { test } from "bun:test";

import * as fc from "fast-check";

import { refund } from "./refunds.ts";

const paid = fc.integer({ min: 1, max: 100_000 });
const cents = fc.integer({ min: -100, max: 200_000 });

test("a refund is never more than the order cost", async () => {
  await fc.assert(
    fc.property(paid, cents, (cost, amount) => {
      const result = refund({ id: "o1", paid: cost, refunds: [] }, amount);
      return !result.ok || amount <= cost;
    }),
    { numRuns: 1000 },
  );
});

test("a refund of zero or less is refused", async () => {
  await fc.assert(
    fc.property(paid, fc.integer({ max: 0 }), (cost, amount) => {
      return !refund({ id: "o1", paid: cost, refunds: [] }, amount).ok;
    }),
    { numRuns: 1000 },
  );
});

test("an accepted refund is written down", async () => {
  await fc.assert(
    fc.property(paid, cents, (cost, amount) => {
      const result = refund({ id: "o1", paid: cost, refunds: [] }, amount);
      return !result.ok || result.order.refunds.at(-1) === amount;
    }),
    { numRuns: 1000 },
  );
});
