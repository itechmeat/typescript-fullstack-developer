/**
 * Template: laws of pure code, checked with fast-check under `bun test`.
 *
 * How to adapt:
 * 1. Replace the SUBJECT block with an import of the real code.
 * 2. Keep one law per property factory. A factory takes the implementation,
 *    so the same law runs on the real subject (must hold) and on a seeded
 *    fault (must be caught).
 * 3. Keep the seeded fault next to the law. A law that cannot catch its
 *    fault proves nothing.
 *
 * Reading: references/formal-verification/property-testing.md
 */
import { describe, expect, test } from "bun:test";

import * as fc from "fast-check";

// SUBJECT (replace with an import) ------------------------------------------

type Fields = ReadonlyMap<string, string>;

interface Codec {
  encode(fields: Fields): string;
  decode(text: string): Fields;
}

const codec: Codec = {
  encode: (fields) =>
    [...fields]
      .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
      .join("&"),
  decode: (text) =>
    new Map(
      text === ""
        ? []
        : text.split("&").map((pair) => {
            const [key = "", value = ""] = pair.split("=");
            return [decodeURIComponent(key), decodeURIComponent(value)] as const;
          }),
    ),
};

function normalizeTags(tags: readonly string[]): string[] {
  const cleaned = tags.map((tag) => tag.trim().toLowerCase()).filter((tag) => tag !== "");
  return [...new Set(cleaned)].toSorted();
}

// SEEDED FAULTS: the smallest plausible mistakes -----------------------------

/** Forgets to escape, so a value holding `&` or `=` breaks the round trip. */
const codecWithoutEscaping: Codec = {
  encode: (fields) => [...fields].map(([key, value]) => `${key}=${value}`).join("&"),
  decode: (text) => codec.decode(text),
};

/** Removes duplicates before lowering the case, so "A" and "a" both survive. */
function normalizeTagsDedupeFirst(tags: readonly string[]): string[] {
  return [...new Set(tags)]
    .map((tag) => tag.trim().toLowerCase())
    .filter((tag) => tag !== "")
    .toSorted();
}

/** Keeps the order of the input, so a shuffled list gives another result. */
function normalizeTagsUnsorted(tags: readonly string[]): string[] {
  return [...new Set(tags.map((tag) => tag.trim().toLowerCase()).filter((tag) => tag !== ""))];
}

// GENERATORS: cover the whole input domain the contract names ----------------

// Any text: `fc.string()` builds printable ASCII and so often `&` and `=`,
// the "binary" unit builds every code point and so rarely one of them.
const text = fc.oneof(fc.string(), fc.string({ unit: "binary" }));
const fields = fc
  .uniqueArray(fc.tuple(text, text), { selector: ([key]) => key })
  .map((pairs) => new Map(pairs));

// Random strings almost never differ only by case or by spaces, and those
// collisions are what the contract is about. The seeded fault showed that
// plain `fc.string()` misses them, so the generator makes them likely.
const tag = fc.oneof(
  fc.string(),
  fc
    .tuple(fc.constantFrom("", " "), fc.constantFrom("a", "A", "b", "B"), fc.constantFrom("", " "))
    .map((parts) => parts.join("")),
);
const tags = fc.array(tag);

// LAWS -----------------------------------------------------------------------

/** Round trip: decoding an encoded value gives the value back. */
const roundTrip = (subject: Codec) =>
  fc.property(fields, (input) => {
    expect(subject.decode(subject.encode(input))).toEqual(new Map(input));
  });

/** Idempotence: normalizing a normalized list changes nothing. */
const idempotent = (normalize: typeof normalizeTags) =>
  fc.property(tags, (input) => {
    const once = normalize(input);
    expect(normalize(once)).toEqual(once);
  });

/** Order independence: the order of the input does not change the result. */
const orderIndependent = (normalize: typeof normalizeTags) =>
  fc.property(
    tags.chain((list) =>
      fc.tuple(fc.constant(list), fc.shuffledSubarray(list, { minLength: list.length })),
    ),
    ([list, shuffled]) => {
      expect(normalize(shuffled)).toEqual(normalize(list));
    },
  );

// RUNS -----------------------------------------------------------------------

/**
 * Resolves to the report of a property that is expected to fail and throws
 * when the property holds. Works whether `fc.assert` throws or rejects.
 */
async function counterexampleOf(
  property: Parameters<typeof fc.assert>[0],
  seed: number,
): Promise<string> {
  try {
    await fc.assert(property, { seed });
  } catch (error) {
    return String(error);
  }
  throw new Error("the property held, so the seeded fault was not caught");
}

describe("field codec", () => {
  test("round trip holds", async () => {
    await fc.assert(roundTrip(codec));
  });

  test("round trip catches the codec that does not escape", async () => {
    expect(await counterexampleOf(roundTrip(codecWithoutEscaping), 1)).toContain("Counterexample");
  });
});

describe("tag normalization", () => {
  test("is idempotent", async () => {
    await fc.assert(idempotent(normalizeTags));
  });

  test("does not depend on the input order", async () => {
    await fc.assert(orderIndependent(normalizeTags));
  });

  test("idempotence catches the variant that removes duplicates too early", async () => {
    expect(await counterexampleOf(idempotent(normalizeTagsDedupeFirst), 1)).toContain(
      "Counterexample",
    );
  });

  test("order independence catches the variant that does not sort", async () => {
    expect(await counterexampleOf(orderIndependent(normalizeTagsUnsorted), 1)).toContain(
      "Counterexample",
    );
  });

  // The cases that the contract names. No law above says what a tag becomes.
  test("tags that differ only by case or by spaces are one tag, an empty one is none", () => {
    expect(normalizeTags(["A", "a", " a", "a ", " "])).toEqual(["a"]);
  });
});
