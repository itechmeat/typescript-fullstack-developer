import { test } from "bun:test";

import * as fc from "fast-check";

import { mergeIntervals, type Interval } from "../src/intervals.ts";

const interval = fc
  .tuple(fc.integer({ min: 0, max: 100_000 }), fc.integer({ min: 0, max: 300 }))
  .map(([start, length]): Interval => [start, start + length]);

const covers = (list: readonly Interval[], point: number) =>
  list.some(([start, end]) => start <= point && point <= end);

test("every end of an input interval is covered by the result", async () => {
  await fc.assert(
    fc.property(fc.array(interval, { maxLength: 2 }), (input) => {
      const merged = mergeIntervals(input);
      return input.every(([start, end]) => covers(merged, start) && covers(merged, end));
    }),
    { numRuns: 10 },
  );
});
