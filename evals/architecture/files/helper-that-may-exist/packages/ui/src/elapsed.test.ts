import { expect, test } from "bun:test";

import { elapsed } from "./elapsed.ts";

const now = new Date("2026-03-10T12:00:00Z");

test("names the largest unit that fits", () => {
  expect(elapsed(new Date("2026-03-07T12:00:00Z"), now)).toBe("3 days ago");
  expect(elapsed(new Date("2026-03-10T10:00:00Z"), now)).toBe("2 hours ago");
});
