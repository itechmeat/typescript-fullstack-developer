/**
 * Template: tests that use the fixtures of `fixtures.ts`. Each test names
 * the fixtures it needs in the first parameter, always destructured: Vitest
 * reads that pattern to decide which fixtures to set up.
 *
 * How to adapt: replace the SUBJECT tests with the statements of the real
 * subject. Keep the near miss next to the case it bounds.
 *
 * Reading: references/vitest/fixtures-and-hooks.md
 */
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";

import { afterAll, describe, expect, vi } from "vitest";

import { openCounterFile, test } from "./fixtures.ts";

// SUBJECT -------------------------------------------------------------------

describe("counter file", () => {
  const usedDirs: string[] = [];

  // The cleanup of a fixture has run when `afterAll` runs, and not yet at the end of its test.
  afterAll(() => {
    expect(usedDirs.filter((dir) => existsSync(dir))).toEqual([]);
  });

  test("continues from the stored value after a reopen", async ({ counter, tempDir }) => {
    usedDirs.push(tempDir);
    await counter.next();
    await counter.next();

    const reopened = openCounterFile(tempDir);

    expect(await reopened.next()).toBe(3);
    expect(await readFile(reopened.path, "utf8")).toBe("3");
  });

  test("starts at 1 in an empty folder", async ({ counter }) => {
    expect(await counter.next()).toBe(1);
  });
});

describe("fake clock fixture", () => {
  test("runs a timer when its time comes, and not before", async ({ clock }) => {
    const fired: number[] = [];
    setTimeout(() => fired.push(clock.now()), 1_000);

    await clock.advance(999);
    expect(fired).toEqual([]);

    await clock.advance(1);
    expect(fired).toEqual([Date.parse("2026-01-01T00:00:01.000Z")]);
  });

  test("the time is real again after it", () => {
    expect(vi.isFakeTimers()).toBe(false);
  });
});
