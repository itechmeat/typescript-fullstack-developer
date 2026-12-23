import { describe, expect, test } from "bun:test";

import * as z from "zod";

import { readProfile, writeProfile } from "./stored.ts";

/** One fixture per version ever written, copied from real data and never edited. */
const fixtures = {
  v1: { name: "Ada King Lovelace" },
  v2: { version: 2, firstName: "Ada", lastName: "Lovelace" },
  v3: { version: 3, firstName: "Ada", lastName: "Lovelace", locale: "en-GB" },
} as const;

describe("readProfile", () => {
  test("every old version upgrades to the latest", () => {
    expect(readProfile(fixtures.v1)).toEqual({
      version: 3,
      firstName: "Ada",
      lastName: "King Lovelace",
      locale: "en",
    });
    expect(readProfile(fixtures.v2)).toEqual({
      version: 3,
      firstName: "Ada",
      lastName: "Lovelace",
      locale: "en",
    });
    expect(readProfile(fixtures.v3)).toEqual(fixtures.v3);
  });

  test("an unknown version is refused, not guessed", () => {
    expect(() => readProfile({ version: 4, firstName: "Ada" })).toThrow(z.ZodError);
  });

  test("what is written reads back unchanged", () => {
    const profile = readProfile(fixtures.v3);
    expect(readProfile(JSON.parse(writeProfile(profile)))).toEqual(profile);
  });

  test("a profile outside the latest schema is not written", () => {
    const profile = readProfile(fixtures.v3);
    expect(() => writeProfile({ ...profile, locale: "" })).toThrow(z.ZodError);
  });
});
