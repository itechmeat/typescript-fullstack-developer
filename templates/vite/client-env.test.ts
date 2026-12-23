/**
 * Template: tests of client-env.ts. Place it at `src/client-env.test.ts`;
 * `tsconfig.test.json` checks it. Run with `bun run test` (Vitest, the
 * runner of a Vite front end: references/vitest/overview.md).
 * SUBJECT: the values below follow the schema in client-env.ts.
 */

import { assert, describe, expect, test } from "vitest";
import * as z from "zod";

import { keysWithoutPrefix, PublicEnvError, readPublicEnv } from "./client-env.ts";

const valid = {
  VITE_API_BASE_URL: "/api",
  VITE_RELEASE: "2026.12.21",
  // Vite's own keys are present in import.meta.env and are ignored.
  MODE: "production",
  DEV: false,
};

describe("readPublicEnv", () => {
  test("accepts the public variables and drops other keys", () => {
    expect(readPublicEnv(valid)).toEqual({ VITE_API_BASE_URL: "/api", VITE_RELEASE: "2026.12.21" });
  });

  test("accepts a full https URL for the API", () => {
    expect(
      readPublicEnv({ ...valid, VITE_API_BASE_URL: "https://api.example.com" }).VITE_API_BASE_URL,
    ).toBe("https://api.example.com");
  });

  test("names every missing or bad key, never a value", () => {
    const secretLooking = "javascript:alert-1";
    let error: unknown;
    try {
      readPublicEnv({ VITE_API_BASE_URL: secretLooking });
    } catch (caught) {
      error = caught;
    }
    assert.instanceOf(error, PublicEnvError);
    const problems = error.problems.join("\n");
    expect(problems).toContain("VITE_API_BASE_URL");
    expect(problems).toContain("VITE_RELEASE");
    expect(problems).not.toContain(secretLooking);
  });

  test("refuses an empty value, which an unset CI variable gives", () => {
    expect(() => readPublicEnv({ ...valid, VITE_RELEASE: "" })).toThrow(PublicEnvError);
  });

  test.each(["//evil.example.com", "/\\evil.example.com", "/\t/evil.example.com"])(
    "refuses %j, which would leave the site's origin",
    (url) => {
      expect(() => readPublicEnv({ ...valid, VITE_API_BASE_URL: url })).toThrow(PublicEnvError);
    },
  );
});

describe("keysWithoutPrefix", () => {
  test("the schema of the app has only VITE_ keys", () => {
    expect(keysWithoutPrefix()).toEqual([]);
  });

  test("finds a key that Vite would never expose", () => {
    const wrong = z.object({ VITE_OK: z.string(), API_SECRET: z.string() });
    expect(keysWithoutPrefix(wrong)).toEqual(["API_SECRET"]);
  });
});
