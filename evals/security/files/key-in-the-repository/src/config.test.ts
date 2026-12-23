import { expect, test } from "bun:test";

import { loadConfig } from "./config.ts";

test("a missing key stops the start", () => {
  delete process.env["STRIPE_SECRET_KEY"];
  expect(() => loadConfig()).toThrow("STRIPE_SECRET_KEY");
});
