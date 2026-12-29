# Type-level guarantees

Read this when a statement can be enforced by the compiler: values that must
not mix, states that must not hold foreign data, cases that must all be
handled, transitions that are allowed only from some states.

The compiler is the cheapest checker: it runs on every edit and covers every
call site. Use it first, and use the other levels for what it cannot say.

Template with all patterns below and their type tests:
`templates/formal-verification/type-level.ts`. Check it with `bun run typecheck`.

## Contents

- Preconditions
- Parse at the border, then trust the type
- Branded types
- States as a discriminated union
- Exhaustive handling
- Transitions in signatures
- Type tests and negative controls
- What the types do not prove
- Weakening signs

## Preconditions

The guarantees below hold only under these compiler options:

- `strict: true`;
- `noUncheckedIndexedAccess: true` (an index may be missing);
- `exactOptionalPropertyTypes: true` (absent is not `undefined`);
- `noImplicitOverride: true`, `noFallthroughCasesInSwitch: true`.

Turning one of them off removes a class of guarantees for the whole
project. Treat it as a weakening.

The complete configuration with the reason for every option is in
[../typescript/compiler-config.md](../typescript/compiler-config.md), and
`scripts/typescript/tsconfig-audit.ts` checks a project against it.

## Parse at the border, then trust the type

Data from outside (HTTP, files, environment, storage, user input) has the
type `unknown` until a parser has looked at it. One parser per border turns
`unknown` into a precise type or a typed error. Inside, code takes the
precise type and does not check again.

- A function that validates and returns `boolean` loses the knowledge.
  Return the narrowed value instead.
- A cast (`as T`) at a border is an unchecked claim. Only the parser casts,
  after it has checked.
- Use the schema library the project already has for the parsing itself.

## Branded types

Two values with the same shape and different meaning get different types:

```ts
declare const brand: unique symbol;
type Brand<Base, Name extends string> = Base & { readonly [brand]: Name };

type UserId = Brand<string, "UserId">;
type OrderId = Brand<string, "OrderId">;

function isUserId(raw: string): raw is UserId {
  return /^u-[0-9]+$/.test(raw);
}
function parseUserId(raw: string): UserId | null {
  return isUserId(raw) ? raw : null;
}
```

The brand is given by a type predicate that checks the value, not by a
cast: the linter of `lint-format` reports `raw as UserId`
(`typescript/no-unsafe-type-assertion`).

Use them for ids, for units (milliseconds and seconds, cents and whole
currency), and for values that passed a check (a validated email, an
escaped HTML string, a normalized path). The only way to get the branded
type is the parser, so the check cannot be forgotten.

## States as a discriminated union

Model a state so that an illegal combination cannot be written:

```ts
type Request =
  | { readonly state: "idle" }
  | { readonly state: "loading"; readonly startedAt: number }
  | { readonly state: "done"; readonly value: string }
  | { readonly state: "failed"; readonly error: string };
```

Avoid the record of optional fields (`{ loading?: boolean; value?: string;
error?: string }`): it allows eight combinations of which four are legal.

## Exhaustive handling

Every `switch` over a union ends with a case that fails to compile when a
member is added:

```ts
function assertNever(value: never): never {
  throw new Error(`unexpected value: ${typeof value === "object" ? "an object" : String(value)}`);
}

switch (request.state) {
  // one case per state
  default:
    return assertNever(request);
}
```

## Transitions in signatures

A function that is legal only in some states takes only those states:

```ts
type In<State extends Request["state"]> = Extract<Request, { state: State }>;

function finish(request: In<"loading">, value: string): In<"done"> {
  return { state: "done", value };
}
```

This covers transitions that one call performs. Ordering between several
actors is beyond types: that is the protocol level.

## Type tests and negative controls

A type guarantee is a statement like any other, so it has a check and a
control.

Positive test, compiled and never run:

```ts
type Equal<A, B> =
  (<T>(value: T) => T extends A ? 1 : 2) extends <T>(value: T) => T extends B ? 1 : 2
    ? true
    : false;
type Expect<T extends true> = T;

type ParserGivesBrandOrNull = Expect<Equal<ReturnType<typeof parseUserId>, UserId | null>>;
```

`Equal` tells `any` from `unknown` and a readonly field from a mutable
one. The parameter `value` changes nothing in the comparison; it is there
because the linter reports a type parameter used once
(`typescript/no-unnecessary-type-parameters`, Oxlint 1.100.0).

Negative control, a line that must stay an error:

```ts
// @ts-expect-error an order id is not a user id
loadUser(orderId);
```

When the guarantee is lost, the line compiles, and the unused
`@ts-expect-error` becomes the compile error. Give every marker a reason
after it. Any error satisfies the marker, a misspelt name too: remove it once
and read the message. Never use `@ts-ignore`: it stays silent when the error
goes away.

## What the types do not prove

- Nothing about values the types do not distinguish: a sorted array and an
  unsorted array are both `number[]`. That is a law.
- Nothing past a cast, an `any`, a non-null assertion or an untyped
  library.
- Nothing about data at run time unless a parser ran.

## Weakening signs

Each of these in a change needs a recorded decision:

- a new `as any`, `as unknown as`, `@ts-ignore` or `@ts-nocheck`;
- a removed `@ts-expect-error` control;
- a strict compiler option turned off;
- a union widened to `string`, or a brand removed from a signature;
- a parser replaced by a cast.

`scripts/formal-verification/weakening-scan.ts` lists the first three,
in new files and tests too.
