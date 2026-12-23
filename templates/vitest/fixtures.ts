/**
 * Template: a test API with fixtures, built with the `test.extend` builder
 * of Vitest 5.1. A fixture is set up only for the tests that destructure
 * it, and its cleanup runs even when the test fails.
 *
 * How to adapt:
 * 1. Replace the SUBJECT block with an import of the real code.
 * 2. Keep one resource per fixture: `onCleanup` may be called once per
 *    fixture, and a fixture that owns two resources leaks one of them.
 * 3. Give a fixture a wider `scope` only when it is expensive and the tests
 *    cannot change it. A shared mutable fixture makes tests depend on order.
 * 4. Tests import `test` from this file, and `expect` from "vitest".
 * 5. In a Vite project, place it with its tests in `src/test/`: the test
 *    program (`templates/vite/tsconfig.test.json`) has the Node types this
 *    file needs, the app program leaves the folder out.
 *
 * Reading: references/vitest/fixtures-and-hooks.md
 */
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { test as base, vi } from "vitest";

// SUBJECT (replace with an import) ------------------------------------------

export interface CounterFile {
  next(): Promise<number>;
  readonly path: string;
}

/** A counter kept in a file, so that it survives a restart of the process. One caller at a time. */
export function openCounterFile(dir: string): CounterFile {
  const path = join(dir, "counter.txt");
  return {
    path,
    async next() {
      const text = await readFile(path, "utf8").catch((error: unknown) => {
        // Only a missing file is an empty counter; another error must not reset it.
        if (error instanceof Error && "code" in error && error.code === "ENOENT") return "0";
        throw error;
      });
      const value = Number(text) + 1;
      await writeFile(path, String(value));
      return value;
    },
  };
}

// Fixtures ------------------------------------------------------------------

export interface FakeClock {
  /** Moves the fake time and runs the timers that fall due, awaiting each. */
  advance(ms: number): Promise<void>;
  now(): number;
}

export const test = base
  // A fresh folder per test, removed after it.
  .extend("tempDir", async ({}, { onCleanup }) => {
    const dir = await mkdtemp(join(tmpdir(), "subject-test-"));
    onCleanup(() => rm(dir, { recursive: true, force: true }));
    return dir;
  })
  // Fake time from a fixed instant, real time again after the test.
  .extend("clock", ({}, { onCleanup }) => {
    vi.useFakeTimers({ now: new Date("2026-01-01T00:00:00.000Z") });
    onCleanup(() => {
      vi.useRealTimers();
    });
    const clock: FakeClock = {
      advance: async (ms) => {
        await vi.advanceTimersByTimeAsync(ms);
      },
      now: () => Date.now(),
    };
    return clock;
  })
  // SUBJECT: the object under test, built on the fixtures it needs.
  .extend("counter", ({ tempDir }) => openCounterFile(tempDir));
