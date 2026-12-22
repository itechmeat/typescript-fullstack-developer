/**
 * Tests of subject-search.ts. Runs in Node, with the router's own functions
 * for reading and writing the search string.
 *
 * Laws:
 * 1. Any search string gives a value of the schema; none throws.
 * 2. What the app writes into the address it reads back unchanged. The
 *    seeded fault, `z.string()` without coercion, fails on hand-typed text
 *    that looks like a number.
 *
 * Reading: references/routing/search-params.md
 */

import { defaultParseSearch, defaultStringifySearch } from "@tanstack/react-router";
import * as fc from "fast-check";
import { describe, expect, test } from "vitest";
import { z } from "zod";

import {
  pageOf,
  SUBJECT_SEARCH_DEFAULTS,
  SUBJECTS_PER_PAGE,
  SubjectSearch,
} from "./subject-search.ts";

const read = (search: string) => SubjectSearch.parse(defaultParseSearch(search));

/** Text that JSON would read as something else, and free text. */
const text = fc.oneof(
  fc.constantFrom("2024", "1.0", "true", "null", "{}", "[1]", '"a"', "-0", "1e3"),
  fc.string({ unit: "grapheme", maxLength: 40 }),
);

describe("SubjectSearch", () => {
  test("law: every address opens the page", async () => {
    await fc.assert(
      fc.property(text, text, text, (q, sort, page) => {
        const search = new URLSearchParams({ q, sort, page }).toString();
        expect(SubjectSearch.safeParse(read(search)).success).toBe(true);
      }),
    );
  });

  test("law: a written search reads back as the same value", async () => {
    await fc.assert(
      fc.property(text, fc.constantFrom("name", "-name"), fc.nat(), (q, sort, n) => {
        const value = SubjectSearch.parse({ q, sort, page: n + 1 });
        expect(read(defaultStringifySearch(value))).toEqual(value);
      }),
    );
  });

  test("a typed number is text, which a plain string schema refuses", () => {
    expect(read("?q=2024").q).toBe("2024");
    expect(z.object({ q: z.string() }).safeParse(defaultParseSearch("?q=2024")).success).toBe(
      false,
    );
  });

  test("wrong values fall back, unknown keys are dropped", () => {
    expect(read("?page=0&sort=size&utm_source=mail")).toEqual(SUBJECT_SEARCH_DEFAULTS);
  });
});

describe("pageOf", () => {
  const items = Array.from({ length: SUBJECTS_PER_PAGE + 1 }, (_, index) => ({
    name: `n${String(index).padStart(3, "0")}`,
  }));

  test("a page past the end is the last page", () => {
    expect(pageOf(items, { sort: "name", page: 99 })).toEqual({
      rows: [{ name: "n020" }],
      page: 2,
      pages: 2,
    });
  });

  test("sorts down and does not change its input", () => {
    expect(pageOf(items, { sort: "-name", page: 1 }).rows[0]?.name).toBe("n020");
    expect(items[0]?.name).toBe("n000");
  });
});
