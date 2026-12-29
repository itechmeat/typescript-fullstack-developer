import { expect, test } from "bun:test";

import { nextDigestAt } from "../src/server/digest/schedule.ts";

test("the digest is always in the future", () => {
  expect(nextDigestAt(new Date("2026-05-04T07:59:00Z"))).toEqual(new Date("2026-05-04T08:00:00Z"));
  expect(nextDigestAt(new Date("2026-05-04T08:00:00Z"))).toEqual(new Date("2026-05-05T08:00:00Z"));
});
