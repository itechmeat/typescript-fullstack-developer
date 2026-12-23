/**
 * Expected failures as values. A function that can fail for a reason the
 * caller must handle returns a Result, and the compiler makes the caller
 * look at the failure before it can read the value.
 *
 * Invariant: `reason` comes from a closed set, so a caller switches on it
 * and never parses a message.
 *
 * Copy the first block as it is. Replace the block marked SUBJECT.
 */

export type Ok<T> = { readonly ok: true; readonly value: T };
export type Err<E> = { readonly ok: false; readonly error: E };
export type Result<T, E> = Ok<T> | Err<E>;

export function ok<T>(value: T): Ok<T> {
  return { ok: true, value };
}

/** `const E` keeps a literal reason narrow, so `err({ reason: "empty" })` is not widened to string. */
export function err<const E>(error: E): Err<E> {
  return { ok: false, error };
}

/**
 * The last case of every switch over a union. A new member makes the call a
 * compile error. The message does not print an object: it can hold a secret.
 */
export function assertNever(value: never): never {
  throw new Error(`unexpected value: ${typeof value === "object" ? "an object" : String(value)}`);
}

/**
 * Turns a function that throws into one that returns a Result. Use it at
 * the one layer where a throwing library meets the code, never deeper.
 */
export function attempt<T, E>(run: () => T, onThrow: (thrown: unknown) => E): Result<T, E> {
  try {
    return ok(run());
  } catch (thrown) {
    return err(onThrow(thrown));
  }
}

export async function attemptAsync<T, E>(
  run: () => Promise<T>,
  onThrow: (thrown: unknown) => E,
): Promise<Result<T, E>> {
  try {
    return ok(await run());
  } catch (thrown) {
    return err(onThrow(thrown));
  }
}

// SUBJECT ----------------------------------------------------------------------
// One function with its closed set of failure reasons. Replace it.

declare const portBrand: unique symbol;
export type Port = number & { readonly [portBrand]: "Port" };

export const PORT_FAILURES = ["not-a-number", "not-whole", "out-of-range"] as const;
export type PortFailure = {
  readonly reason: (typeof PORT_FAILURES)[number];
  readonly message: string;
};

export function parsePort(raw: string): Result<Port, PortFailure> {
  const trimmed = raw.trim();
  // Number() alone reads "" as 0, "0x50" as 80 and "8e1" as 80.
  const value = /^-?\d+(?:\.\d+)?$/.test(trimmed) ? Number(trimmed) : Number.NaN;
  if (Number.isNaN(value))
    return err({ reason: "not-a-number", message: `"${raw}" is not a number` });
  if (!Number.isInteger(value))
    return err({ reason: "not-whole", message: `${value} is not a whole number` });
  if (!isPort(value))
    return err({ reason: "out-of-range", message: `${value} is outside 1-65535` });
  return ok(value);
}

/** The one place a number becomes a Port: a predicate that checks the whole invariant. */
function isPort(value: number): value is Port {
  return Number.isInteger(value) && value >= 1 && value <= 65_535;
}

/** How a caller reads a Result: narrow first, and handle every reason. */
export function describePort(raw: string): string {
  const parsed = parsePort(raw);
  if (parsed.ok) return `port ${parsed.value}`;
  switch (parsed.error.reason) {
    case "not-a-number":
    case "not-whole":
      return "the port must be a whole number";
    case "out-of-range":
      return "the port must be between 1 and 65535";
    default:
      return assertNever(parsed.error.reason);
  }
}
