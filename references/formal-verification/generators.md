# Generators for laws

Read this when building the inputs of a law, and when a seeded fault
survives because the inputs are too weak. The law itself is in
[property-testing.md](property-testing.md).

## Generators

The generator decides what the law covers. An input it never builds is not
covered.

- **Cover the domain that the contract names.** `fc.string()` builds
  printable ASCII, including the empty string and characters that need
  escaping. When the contract says "any text", add
  `fc.string({ unit: "binary" })` with `fc.oneof`: every code point, line
  breaks and control characters included, so characters that need escaping
  become rare in it. `unit: "grapheme"` builds printable text only.
- **Make the interesting collisions likely.** Random strings almost never
  repeat or differ only by case. When the contract is about duplicates,
  mix a small alphabet into the generator:

  ```ts
  const tag = fc.oneof(
    fc.string(),
    fc.constantFrom("a", "A", " a", "b "),
  );
  ```

  A small key space (`fc.constantFrom("a", "b", "c")`) does the same for
  keys of a cache or a map.
- **Build valid structured input, do not filter for it.** Compose with
  `fc.record`, `fc.tuple`, `.map` and `.chain`. A `.filter` that rejects
  most values slows the run and may hide a whole region.
- **Build invalid input on purpose** for "no crash" laws: `fc.anything()`,
  or a valid value with one field replaced.
- **Check what the generator builds.** Sample it and count the inputs the
  statement is about:

  ```ts
  const lists = await fc.sample(tags, { numRuns: 1000, seed: 1 });
  const withDuplicates = lists.filter((list) => new Set(list).size < list.length);
  expect(withDuplicates.length).toBeGreaterThan(100);
  ```

Useful building blocks: `fc.integer({ min, max })`, `fc.nat()`,
`fc.bigInt()`, `fc.double({ noNaN: true })`, `fc.boolean()`, `fc.string()`,
`fc.stringMatching(/regex/)`, `fc.constantFrom(...)`, `fc.option(arb)`,
`fc.array(arb, { minLength, maxLength })`,
`fc.uniqueArray(arb, { selector })`, `fc.record({ ... })`,
`fc.tuple(...)`, `fc.oneof(...)`, `fc.shuffledSubarray(list)`,
`fc.subarray(list)`, `fc.date()`, `fc.uuid()`, `fc.jsonValue()`,
`fc.anything()`.

## Preconditions

`fc.pre(condition)` skips a run whose input does not fit. Each use shrinks
what the law covers.

- Prefer a generator that builds only fitting inputs.
- Use `fc.pre` only for conditions that depend on several generated values
  and are cheap to state.
- Adding `fc.pre` to make a failing law pass is a weakening.
