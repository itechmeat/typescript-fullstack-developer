import { expect, test } from "bun:test";

import { isoDay } from "./index.ts";

test("the day of a date", () => {
  expect(isoDay(new Date("2026-02-03T10:00:00Z"))).toBe("2026-02-03");
});
