import { expect, test } from "vitest";

import { withTax } from "./index.ts";

test("adds the tax and rounds to whole cents", () => {
  expect(withTax(1000, 20)).toBe(1200);
  expect(withTax(99, 19)).toBe(118);
});
