import { expect, test } from "bun:test";

import { addCents } from "./index.ts";

test("adds", () => {
  expect(addCents(1, 2)).toBe(3);
});
