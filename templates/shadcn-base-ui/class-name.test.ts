/**
 * Template: the class helper tested as a pure function, on Node.
 * Reading: references/shadcn-base-ui/component-anatomy.md
 */
import { describe, expect, test } from "vitest";

import { withClass } from "./class-name.ts";

describe("withClass", () => {
  test("a string from the caller follows the wrapper's class", () => {
    expect(withClass("root", "wide")).toBe("root wide");
  });

  test("no class from the caller leaves the wrapper's class alone", () => {
    expect(withClass("root", undefined)).toBe("root");
    expect(withClass("root", "")).toBe("root");
  });

  test("a function from the caller stays a function of the part's state", () => {
    const merged = withClass<{ open: boolean }>("root", (state) =>
      state.open ? "shown" : undefined,
    );
    expect(typeof merged).toBe("function");
    if (typeof merged !== "function") throw new Error("expected a function");
    expect(merged({ open: true })).toBe("root shown");
    expect(merged({ open: false })).toBe("root");
  });

  test("nothing on either side gives no class attribute at all", () => {
    expect(withClass(undefined, undefined)).toBeUndefined();
  });
});
