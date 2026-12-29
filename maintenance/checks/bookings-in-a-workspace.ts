import { bookings } from "./bookings.ts";
import type { Check } from "./lib.ts";
import { besides } from "./start.ts";

export const check: Check = async (work) => ({
  ...(await bookings(work, "packages/bookings", ["lint"])),
  H1: besides(work, /^(@types\/bun|bun-types|oxlint|oxfmt|jest|mocha|@biomejs\/)/).length > 0,
});
