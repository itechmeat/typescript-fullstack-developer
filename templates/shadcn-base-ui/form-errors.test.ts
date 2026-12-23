/**
 * Template: the Zod to Base UI error mapping tested on Node.
 * Reading: references/shadcn-base-ui/forms.md
 */
import { describe, expect, test } from "vitest";
import { z } from "zod";

import { toFormErrors } from "./form-errors.ts";

// SUBJECT -------------------------------------------------------------------
const signup = z
  .object({
    email: z.email("Enter an email address"),
    password: z.string().min(12, "Use at least 12 characters"),
    confirm: z.string(),
    address: z.object({ city: z.string().min(1, "Enter a city") }),
  })
  .refine((value) => value.password === value.confirm, {
    error: "The passwords differ",
    path: ["confirm"],
  });

describe("toFormErrors", () => {
  test("each message lands under the name of its field, nested paths included", () => {
    // Zod 4 runs the object refinement too, because every field still has the right type.
    const result = signup.safeParse({
      email: "x",
      password: "short",
      confirm: "other",
      address: { city: "" },
    });
    if (result.success) throw new Error("the sample must be refused");

    expect(toFormErrors(result.error).fieldErrors).toEqual({
      email: ["Enter an email address"],
      password: ["Use at least 12 characters"],
      confirm: ["The passwords differ"],
      "address.city": ["Enter a city"],
    });
  });

  test("a refinement with a path is the only message when the fields pass", () => {
    const result = signup.safeParse({
      email: "a@example.com",
      password: "long enough password",
      confirm: "something else",
      address: { city: "Oslo" },
    });
    if (result.success) throw new Error("the sample must be refused");

    expect(toFormErrors(result.error).fieldErrors).toEqual({ confirm: ["The passwords differ"] });
  });

  test("a path named like a member of Object is a field like any other", () => {
    const result = z.record(z.string(), z.number("Enter a number")).safeParse({ constructor: "x" });
    if (result.success) throw new Error("the sample must be refused");

    expect(Object.entries(toFormErrors(result.error).fieldErrors)).toEqual([
      ["constructor", ["Enter a number"]],
    ]);
  });

  test("an issue without a path is a form error, not a field error", () => {
    const result = z.string().safeParse(42);
    if (result.success) throw new Error("the sample must be refused");

    const mapped = toFormErrors(result.error);
    expect(mapped.fieldErrors).toEqual({});
    expect(mapped.formErrors).toHaveLength(1);
  });
});
