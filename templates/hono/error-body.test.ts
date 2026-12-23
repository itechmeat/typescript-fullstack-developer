/**
 * Template: the statements about the body of a refusal. A client marks a
 * field by its pointer, so two fields never share one, and a hostile input
 * neither grows the answer nor brings a value back in it.
 *
 * How to adapt: nothing to edit.
 * Reading: references/hono/errors.md
 */
import { describe, expect, test } from "bun:test";

import * as z from "zod";

import { MAX_DETAILS, MAX_POINTER, detailsOf, invalidInput, toPointer } from "./error-body.ts";

const Order = z.strictObject({
  email: z.email(),
  items: z.array(z.strictObject({ sku: z.string().min(1), qty: z.int().min(1) })).min(1),
});

const detailsFor = (schema: z.ZodType, input: unknown) => {
  const result = schema.safeParse(input);
  if (result.success) throw new Error("expected a failure");
  return detailsOf(result.error.issues);
};

describe("toPointer", () => {
  test("the root is the empty string", () => {
    expect(toPointer([])).toBe("");
  });

  test("a key with a slash or a tilde stays apart from a nested path", () => {
    expect(toPointer(["a/b", "c~d", 0])).toBe("/a~1b/c~0d/0");
  });

  test("a step given as an object is its key", () => {
    expect(toPointer([{ key: "items" }, 0])).toBe("/items/0");
  });
});

describe("detailsOf", () => {
  test("names each field by its pointer and keeps the code of the issue", () => {
    const details = detailsFor(Order, { email: "nope", items: [{ sku: "", qty: 0 }] });
    expect(details.map(({ path, code }) => [path, code])).toEqual([
      ["/email", "invalid_format"],
      ["/items/0/sku", "too_small"],
      ["/items/0/qty", "too_small"],
    ]);
  });

  test("each unknown key is a detail at that key", () => {
    const input = { email: "a@b.co", items: [{ sku: "x", qty: 1 }], admin: true, role: "owner" };
    expect(detailsFor(Order, input)).toEqual([
      { path: "/admin", code: "unrecognized_keys", message: "Unknown field" },
      { path: "/role", code: "unrecognized_keys", message: "Unknown field" },
    ]);
  });

  test("the name of an unknown key is cut", () => {
    const input = { ["k".repeat(100_000)]: 1 };
    expect(detailsFor(z.strictObject({}), input)[0]?.path).toHaveLength(MAX_POINTER);
  });

  test("no value of the input is in the details", () => {
    const secret = "hunter2-very-secret";
    const details = detailsFor(z.object({ password: z.string().min(64) }), { password: secret });
    expect(JSON.stringify(details)).not.toContain(secret);
  });
});

describe("invalidInput", () => {
  const bodyFor = (count: number) => {
    const result = z.array(z.string()).safeParse(Array.from({ length: count }, (_, i) => i));
    if (result.success) throw new Error("expected a failure");
    return invalidInput("json", result.error.issues);
  };

  test("the number of details is bounded and the message says what is missing", () => {
    const body = bodyFor(MAX_DETAILS * 10);
    expect(body.details).toHaveLength(MAX_DETAILS);
    expect(body.message).toBe("Invalid request body: the first 50 of 500 problems");
  });

  test("a complete list says nothing about a cut", () => {
    const body = bodyFor(MAX_DETAILS);
    expect(body.details).toHaveLength(MAX_DETAILS);
    expect(body.message).toBe("Invalid request body");
  });
});
