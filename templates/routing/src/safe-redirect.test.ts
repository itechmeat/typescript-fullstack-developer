/**
 * Tests of safe-redirect.ts: one law and the named attacks. Runs in Node.
 *
 * The law: whatever the target is, a browser that follows the result stays
 * on the origin of the app. The seeded fault is the check that is usually
 * written by hand; the last test shows that the law refuses it.
 *
 * Reading: references/routing/guards-and-context.md
 */

import * as fc from "fast-check";
import { describe, expect, test } from "vitest";

import { REDIRECT_FALLBACK, safeRedirect } from "./safe-redirect.ts";

const APP = "https://app.example";

/** A slash, then pieces that mean something to a URL parser, in any order. Free text finds nothing. */
const pieces = fc
  .array(
    fc.constantFrom("/", "\\", ".", "\t", "\n", ":", "@", "?", "#", "%2f", "a", "evil.example"),
    {
      maxLength: 6,
    },
  )
  .map((parts) => `/${parts.join("")}`);
const target = fc.oneof({ weight: 4, arbitrary: pieces }, { weight: 1, arbitrary: fc.string() });

async function staysInside(check: (target: string) => string): Promise<void> {
  await fc.assert(
    fc.property(target, (value) => {
      expect(new URL(check(value), APP).origin).toBe(APP);
    }),
    { numRuns: 2_000 },
  );
}

describe("safeRedirect", () => {
  test("law: the result never leaves the app", async () => {
    await staysInside(safeRedirect);
  });

  test("law: a checked target is not changed by a second check", async () => {
    await fc.assert(
      fc.property(target, (value) => {
        const once = safeRedirect(value);
        expect(safeRedirect(once)).toBe(once);
      }),
    );
  });

  test("the law refuses the check that is usually written by hand", async () => {
    const naive = (value: string) =>
      value.startsWith("/") && !value.startsWith("//") ? value : REDIRECT_FALLBACK;
    await expect(staysInside(naive)).rejects.toThrow(/Property failed/);
  });

  test.each([
    "https://evil.example",
    "//evil.example",
    "/\\evil.example",
    "/\t/evil.example",
    "/.//evil.example",
    "javascript:alert(1)",
    "",
  ])("refuses %j", (value) => {
    expect(safeRedirect(value)).toBe(REDIRECT_FALLBACK);
  });

  test("keeps the path, the search and the hash", () => {
    expect(safeRedirect("/subjects?q=ada&page=2#top")).toBe("/subjects?q=ada&page=2#top");
  });
});
