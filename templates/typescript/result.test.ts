import { describe, expect, test } from "bun:test";

import {
  assertNever,
  attempt,
  attemptAsync,
  describePort,
  err,
  ok,
  parsePort,
  PORT_FAILURES,
} from "./result.ts";
import type { Port, PortFailure, Result } from "./result.ts";

// Checked by the compiler, not by a test: the types the functions promise.
type Equal<A, B> =
  (<T>(value: T) => T extends A ? 1 : 2) extends <T>(value: T) => T extends B ? 1 : 2
    ? true
    : false;
type Expect<T extends true> = T;
export type ParseGivesResult = Expect<
  Equal<ReturnType<typeof parsePort>, Result<Port, PortFailure>>
>;
const literal = err({ reason: "empty" });
export type ErrKeepsTheLiteral = Expect<Equal<typeof literal.error.reason, "empty">>;

describe("parsePort", () => {
  test("accepts the edges of the range", () => {
    // Widening a Port to a number is safe; the other way only parsePort may do.
    const values: (number | null)[] = ["1", " 65535 "].map((raw) => {
      const parsed = parsePort(raw);
      return parsed.ok ? parsed.value : null;
    });
    expect(values).toEqual([1, 65_535]);
  });

  test.each([
    ["", "not-a-number"],
    ["http", "not-a-number"],
    ["0x50", "not-a-number"],
    ["8e1", "not-a-number"],
    ["80.5", "not-whole"],
    ["0", "out-of-range"],
    ["65536", "out-of-range"],
  ] as const)("refuses %p with the reason %s", (raw, reason) => {
    const parsed = parsePort(raw);
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error.reason).toBe(reason);
  });

  test("every declared reason is produced by some input", () => {
    const seen = new Set(
      ["", "80.5", "0"].flatMap((raw) => {
        const parsed = parsePort(raw);
        return parsed.ok ? [] : [parsed.error.reason];
      }),
    );
    expect([...seen].toSorted()).toEqual(PORT_FAILURES.toSorted());
  });

  test("the value cannot be read before the failure is ruled out", () => {
    const parsed = parsePort("8080");
    // @ts-expect-error `value` exists only on the ok branch
    expect(parsed.value).toBe(8080);
  });
});

test("describePort handles every reason", () => {
  expect(describePort("8080")).toBe("port 8080");
  expect(describePort("x")).toBe("the port must be a whole number");
  expect(describePort("70000")).toBe("the port must be between 1 and 65535");
});

test("assertNever throws, and does not print an object", () => {
  // @ts-expect-error a value that is still possible does not compile
  expect(() => assertNever(1n)).toThrow("unexpected value: 1");
  // @ts-expect-error the same for an object
  expect(() => assertNever({ token: "s3cr3t" })).toThrow("unexpected value: an object");
});

describe("attempt", () => {
  test("keeps the value", () => {
    expect(attempt(() => JSON.parse("[1]") as unknown, String)).toEqual(ok([1]));
  });

  test("turns a throw into a failure and hands over what was thrown", () => {
    const result = attempt(
      () => JSON.parse("{") as unknown,
      (thrown) => (thrown instanceof SyntaxError ? "bad-json" : "unknown"),
    );
    expect(result).toEqual(err("bad-json"));
  });

  test("works for a rejected promise", async () => {
    const result = await attemptAsync(
      () => Promise.reject(new Error("offline")),
      (thrown) => (thrown instanceof Error ? thrown.message : "unknown"),
    );
    expect(result).toEqual(err("offline"));
  });
});
