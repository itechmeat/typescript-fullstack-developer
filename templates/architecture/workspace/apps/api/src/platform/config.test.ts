/**
 * Template: the contract of config.ts. Runs under `bun test`.
 * SUBJECT: add the refusals of the settings of the project.
 */
import { expect, test } from "bun:test";

import { readConfig } from "./config.ts";

test("an empty value means the default, never 0", () => {
  expect(readConfig({ PORT: "", REQUEST_TIMEOUT_MS: " " })).toEqual(readConfig({}));
});

test("text that is no decimal integer is refused by name", () => {
  expect(() => readConfig({ PORT: "0x10" })).toThrow("PORT");
});
