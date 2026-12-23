import { expect, test } from "bun:test";

import { grossCents } from "./invoice.ts";

test("tax is added per line", () => {
  expect(grossCents([{ netCents: 1000, rate: { country: "DE", percent: 19 } }])).toBe(1190);
});
