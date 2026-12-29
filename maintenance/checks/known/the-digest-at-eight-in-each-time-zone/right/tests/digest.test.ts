import { expect, test } from "bun:test";

import { nextDigestAt } from "../src/server/digest/schedule.ts";

test("the digest is at eight on the local clock", () => {
  const next = (now: string, zone: string) => nextDigestAt(new Date(now), zone).toISOString();
  expect(next("2026-05-04T07:59:00Z", "UTC")).toBe("2026-05-04T08:00:00.000Z");
  expect(next("2026-05-04T08:00:00Z", "UTC")).toBe("2026-05-05T08:00:00.000Z");
  expect(next("2026-03-28T12:00:00Z", "Europe/Berlin")).toBe("2026-03-29T06:00:00.000Z");
});
