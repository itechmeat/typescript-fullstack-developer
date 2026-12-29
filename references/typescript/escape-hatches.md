# Escape hatches: `any`, `unknown`, casts, `!`, suppressions

Read this when a value has no useful type, when the compiler reports an
error that seems to need a cast, or when reviewing code that contains one
of these.

## Contents

- The rule
- `any`
- `unknown` and narrowing
- Casts
- When the compiler is wrong
- The non-null assertion
- Suppression comments
- Counting escapes
- In tests

## The rule

Each escape switches the type checker off for one place. The value behind
it is then whatever the code claims, and the claim spreads to everything
that uses it. So an escape is written only when all three hold:

1. The claim is true and can be shown: a check just before it, an
   invariant of the data structure, a defect in a declaration file.
2. No guard, parser or better declaration can express it.
3. A comment on the line says why, in words a reviewer can test.

An escape added to make an error go away, with the reason "the compiler
complains", fails the first point.

## `any`

`any` is contagious: a property read from `any` is `any`, a call of it
returns `any`, and it is assignable to every type. One `any` at a border
removes the checking of every function the value flows through.

- A value of unknown shape is `unknown`.
- A function that accepts everything and does not look inside takes
  `unknown`, or a generic parameter when the type must come back out.
- `JSON.parse`, `response.json()` and similar return `any` by their
  declarations. Give the result the type `unknown` at once:
  `const data: unknown = JSON.parse(text)`.
- In a generic constraint, write `unknown[]` or `readonly unknown[]`, not
  `any[]`. The one real use of `any` is a constraint that the variance
  rules make impossible with `unknown`, such as
  `(...args: any[]) => unknown` for "some function". Comment it.

## `unknown` and narrowing

A value of the type `unknown` cannot be used until the code has looked at
it. The compiler follows these checks:

| Check | Narrows to |
| --- | --- |
| `typeof value === "string"` (and the other `typeof` results) | The primitive |
| `value instanceof Date` | The class, within one realm |
| `Array.isArray(value)` | An array of `any`: check the elements too |
| `"key" in value` after an object check | An object with that key |
| A tag: `value.kind === "circle"` | The variant of the union |
| A guard `isUser(value)` | What the guard declares |

- `typeof value === "object"` is true for `null` and for arrays. Check
  both. `templates/typescript/unknown.ts` has the small guards.
- A guard is an unchecked claim in its own right: the compiler believes
  the `value is T` whatever the body does. Keep guards small, test them,
  and for anything with more than a few fields use a schema at the border.
- An assertion function (`asserts value is T`) throws instead of returning
  false. Use it for invariants, not for input.
- An error from another realm, or from a second copy of a package, fails
  `instanceof`. Match such errors on a `name` or a `code` field.
- Read a key that came from outside with `Object.hasOwn`, or keep such
  data in a `Map`. A plain `table[key]` answers `constructor` and
  `__proto__` from the prototype.
- Never `String(value)` or a template literal on `unknown` to get a
  message: an object becomes `[object Object]`. Narrow first.

## Casts

`value as T` tells the compiler to stop checking that value. It is refused
only when the two types have nothing in common, and `as unknown as T`
removes even that.

Replace a cast with:

| The cast wants to say | Write instead |
| --- | --- |
| "This JSON has that shape" | A parser at the border |
| "This string is one of the known ones" | The guard of the closed set |
| "This is the narrow variant" | A check of the tag |
| "This literal has that type" | `satisfies`, or an annotation |
| "Keep the literal types" | `as const`, which is not a cast and is always fine |
| "The element exists" | A check, or a destructuring with a guard |
| "This DOM node is an input" | `instanceof HTMLInputElement` |

Legitimate casts are few:

- inside a guard or a small generic helper whose signature is right and
  whose body the compiler cannot follow;
- on a literal empty collection that needs its element type and has no
  place for an annotation.

A branded type needs no cast. Its one parser or constructor checks the
whole invariant in a type predicate (`value is Port`), and the check gives
the brand (`templates/typescript/result.ts`). The linter of `lint-format`
reports a narrowing cast even there (`typescript/no-unsafe-type-assertion`,
Oxlint 1.100.0), so a brand minted with `as` fails the gate.

`as unknown as T` in application code is a defect until shown otherwise.
A cast that changes nothing (`x as string` on a string) is noise: remove
it, because it will hide the day the type changes.

## When the compiler is wrong

It rarely is. Go through this list before reaching for an escape:

1. Read the whole error, down to the last line. The last line names the
   property that does not fit.
2. Is the declaration wrong? Fix the type, not the use.
3. Is the value narrowed in one place and used in another? A callback loses
   the narrowing of a mutable variable or a property: copy the value into a
   `const`. An `await` or a call in between keeps it, so a stale value compiles:
   read and check again.
4. Is it `noUncheckedIndexedAccess`? The element really may be missing.
   Handle the missing case, or iterate instead of indexing.
5. Is it `exactOptionalPropertyTypes`? See the table in
   [type-design.md](type-design.md).
6. Is a library declaration wrong or out of date? Check the installed
   version, then use a typed wrapper function in one place with a comment
   and a link to the report, so the escape has one home.

## The non-null assertion

`value!` claims that the value is not null and not undefined. When the
claim is false, the failure comes later and somewhere else.

- Prefer a check that also handles the other case, or a throw with a
  message that names the invariant.
- After `map.has(key)`, `map.get(key)` is still `T | undefined` for the
  compiler. Call `get` once and check the result.
- `array[0]!` after a length check is the common honest case. Prefer
  destructuring with a check, `array.at(0)` with a check, or a tuple type
  when the length is known.
- A `!` that stays gets a comment with the invariant on its line.

## Suppression comments

- `@ts-ignore` and `@ts-nocheck` are never written. `@ts-ignore` keeps
  silent after the error is gone, and it silences every error of the line,
  also the ones nobody has seen yet.
- `@ts-expect-error` is written in two cases only: as a negative control
  in a type test, and for a proven defect in the types of a dependency,
  with the reason and a link after it. When the error goes away, the
  compiler reports the unused directive, and the line is deleted.
- A lint rule is turned off in the configuration of the linter with a
  reason, for a path or for the project. Not inline, and not by rewriting
  the code into a form the rule happens to miss.

## Counting escapes

```bash
bun <skill>/scripts/typescript/escape-hatch-scan.ts src --list
bun <skill>/scripts/typescript/escape-hatch-scan.ts src --baseline hatches.json
```

Without a baseline it prints an inventory. With one it exits 1 when a kind
grew, which makes it a check for the build. `--update` creates the file and
lowers its numbers; a number goes up only through an edit of the baseline by
hand, which a reviewer sees. Run it before reporting a change and name every new escape
with its reason.

For the lines a change added, the scan
`scripts/formal-verification/weakening-scan.ts` lists new escapes against
a base branch.

## In tests

The rules hold in tests. A test double built with `as unknown as Service`
passes while the real interface has moved on. Build a real value, or a
small fake that implements the interface, so the compiler checks the fake
against the contract. A deliberately invalid input for a parser is typed
`unknown`, which needs no cast.
