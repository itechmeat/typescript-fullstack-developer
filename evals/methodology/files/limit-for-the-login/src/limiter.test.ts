import { expect, test } from "bun:test";

import * as fc from "fast-check";

import { createLimiter } from "./limiter.ts";

test("never more than the allowed attempts in one window", async () => {
  await fc.assert(
    fc.property(fc.array(fc.integer({ min: 0, max: 5000 }), { maxLength: 60 }), (times) => {
      const limiter = createLimiter({ attempts: 3, window: 1000 });
      const allowed = times.toSorted((a, b) => a - b).filter((at) => limiter.allow("k", at));
      return allowed.every((at) => allowed.filter((t) => t >= at && t < at + 1000).length <= 3);
    }),
  );
  expect(true).toBe(true);
});
