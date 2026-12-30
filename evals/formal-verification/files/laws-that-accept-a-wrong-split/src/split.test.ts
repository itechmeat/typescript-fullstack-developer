import { test } from "bun:test";

import * as fc from "fast-check";

import { split } from "./split.ts";

const bill = fc.integer({ min: 0, max: 1_000_000 });
const people = fc.integer({ min: 1, max: 20 });

test("the shares add up to the bill", async () => {
  await fc.assert(
    fc.property(bill, people, (cents, count) => {
      return split(cents, count).reduce((sum, share) => sum + share, 0) === cents;
    }),
  );
});

test("no share is negative", async () => {
  await fc.assert(
    fc.property(bill, people, (cents, count) => split(cents, count).every((share) => share >= 0)),
  );
});
