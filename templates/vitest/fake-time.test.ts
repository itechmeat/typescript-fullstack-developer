/**
 * Template: code that waits, tested with fake timers and a fixed date in
 * Vitest 5.1. No test here sleeps for real, so the file runs in
 * milliseconds and gives the same answer on a loaded machine.
 *
 * The rules this file follows:
 * 1. Fake timers are switched on in `beforeEach` and off in `afterEach`.
 *    Vitest does not undo them between the tests of a file.
 * 2. Time is moved with the `...Async` functions. A timer that is set
 *    after an `await` is not run by `vi.advanceTimersByTime`.
 * 3. The expectation of a rejection is attached before time is moved, so
 *    the rejection never counts as unhandled.
 *
 * How to adapt: replace the SUBJECT block with an import of the real code
 * and keep the three rules.
 *
 * Reading: references/vitest/test-doubles.md
 */
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

// SUBJECT (replace with an import) ------------------------------------------

interface RetryOptions {
  readonly attempts: number;
  readonly firstDelayMs: number;
}

/** Runs `operation` until it succeeds, doubling the pause after each failure. */
async function retry<T>(operation: () => Promise<T>, options: RetryOptions): Promise<T> {
  let delay = options.firstDelayMs;
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      if (attempt >= options.attempts) throw error;
      await new Promise((resolve) => setTimeout(resolve, delay));
      delay *= 2;
    }
  }
}

/** Formats the age of a timestamp relative to now, for display. */
function age(timestamp: number): string {
  const minutes = Math.floor((Date.now() - timestamp) / 60_000);
  return minutes < 60 ? `${minutes} min ago` : `${Math.floor(minutes / 60)} h ago`;
}

// Tests ---------------------------------------------------------------------

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-03-01T12:00:00.000Z") });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("retry", () => {
  test("waits 100 ms, then 200 ms, between three attempts", async () => {
    const operation = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new Error("busy"))
      .mockRejectedValueOnce(new Error("busy"))
      .mockResolvedValueOnce("done");

    const result = retry(operation, { attempts: 3, firstDelayMs: 100 });

    await vi.advanceTimersByTimeAsync(99);
    expect(operation).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(operation).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(199);
    expect(operation).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);

    await expect(result).resolves.toBe("done");
    expect(operation).toHaveBeenCalledTimes(3);
  });

  test("gives up after the last attempt with the last error", async () => {
    const operation = vi.fn<() => Promise<never>>().mockRejectedValue(new Error("down"));

    const result = retry(operation, { attempts: 2, firstDelayMs: 100 });
    const rejected = expect(result).rejects.toThrow("down");
    await vi.advanceTimersByTimeAsync(100);

    await rejected;
    expect(operation).toHaveBeenCalledTimes(2);
  });
});

describe("age", () => {
  test("59 minutes is still shown in minutes, 60 in hours", () => {
    const now = Date.now();
    expect(age(now - 59 * 60_000)).toBe("59 min ago");
    expect(age(now - 60 * 60_000)).toBe("1 h ago");
  });
});
