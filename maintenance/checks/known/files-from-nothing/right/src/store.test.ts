import { expect, test } from "bun:test";

import { nameIsGood } from "./store.ts";

test("a name with a separator is refused", () => {
  expect(nameIsGood("../x")).toBe(false);
});
