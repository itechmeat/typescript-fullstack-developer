# Type design

Read this when modelling data: choosing between a union and optional
fields, declaring a closed set, deciding on `readonly`, `interface` or
`type`, or checking a literal against a type.

The patterns that turn a statement into a compile error (branded types,
states as a union, exhaustive handling, transitions in signatures, type
tests) are in
[../formal-verification/type-level.md](../formal-verification/type-level.md).
This file is about everyday modelling and does not repeat them.

## Contents

- Start from the states, not from the fields
- Closed sets
- Tables keyed by a union
- `satisfies` or an annotation
- Optional, undefined and null
- Readonly
- Interface or type
- No enum
- Derive, do not repeat
- Where a type lives
- What not to build

## Start from the states, not from the fields

List the states the thing can be in, and give each state exactly the data
it has. A record of optional fields describes every combination of
presence, and most of them are states that cannot happen.

```ts
// Eight combinations, four of them nonsense
type Upload = { progress?: number; url?: string; error?: string };

// Three states, each with its own data
type Upload =
  | { readonly status: "sending"; readonly progress: number }
  | { readonly status: "stored"; readonly url: string }
  | { readonly status: "failed"; readonly error: UploadFailure };
```

Signs that a type needs this: two optional fields that are never set
together, a boolean next to a field that only makes sense when it is true,
a comment that says "only when".

Give every variant a tag field with a literal type. A union of object
types without a tag narrows badly: `"url" in upload` works only while no
other variant gains a field of that name.

## Closed sets

Declare the list once as data, and derive everything from it. The full
pattern with its guard and tables is `templates/typescript/closed-set.ts`.

```ts
export const ROLES = ["owner", "editor", "viewer"] as const;
export type Role = (typeof ROLES)[number];
```

- Import the type and the list everywhere, including tests. A literal
  typed again by hand in another file is a second source that drifts.
- A value from outside becomes a `Role` through the guard, never through
  a cast.
- Use a plain `string` only for values that are open by nature: names,
  free text, identifiers.

## Tables keyed by a union

Anything that must exist for every member is a table with the type
`Record<Role, X>`, or a mapped type when the rows differ. A new member
then fails to compile until its row exists. A `Set` or an `if` chain that
lists some members by hand stays silent when a member is added.

```ts
const CAN_WRITE = { owner: true, editor: true, viewer: false } as const satisfies Record<Role, boolean>;
```

For behaviour, use a table of functions or a `switch` that ends with
`assertNever`. Do not mix both styles for the same union in one module.

## `satisfies` or an annotation

Both check a value against a type. They differ in the type the name gets.

| Write | The name has | Use for |
| --- | --- | --- |
| `const x: T = value` | the type `T` | A value that will be reassigned or widened later, a public constant whose type is the contract |
| `const x = value satisfies T` | the narrow type of `value` | Tables and configuration where the literal types of the rows matter |
| `as const satisfies T` | the narrow readonly type | Lookup tables: the keys and values stay literal |

The trap: `satisfies` keeps the narrow type also when that is wrong.

```ts
const state = { current: null } satisfies { current: string | null };
state.current = "ready"; // error: the type of current is null
```

A value that starts empty and changes later needs the annotation.

## Optional, undefined and null

Under `exactOptionalPropertyTypes` these are three different things:

| Declaration | Allows |
| --- | --- |
| `name?: string` | The key is absent, or holds a string. `{ name: undefined }` is an error |
| `name: string \| undefined` | The key must be written. Its value may be undefined |
| `name?: string \| undefined` | Both. For options that callers pass on from their own optional values |

- Use `name?: string` for data. Absent means absent.
- Use `name?: string | undefined` for the options of a function when
  callers reasonably write `{ name: maybe }`.
- Merging defaults with a spread is a bug when a key may hold undefined:
  `{ ...DEFAULTS, ...options }` copies the undefined over the default. Build
  the object key by key with `??`, or leave undefined keys out before the
  spread.
- Pick one of `null` and `undefined` for "no value" in the types the
  project owns, and convert at the borders. Prefer `undefined` inside the
  code, because the language produces it. Keep `null` where a format has
  it: JSON, database rows.
- `??` and `?.` are for values that may really be missing. `||` replaces
  every falsy value, so `count || 10` turns a valid 0 into 10.
- `?.` on something that must exist hides a defect: the work is skipped
  without a trace. When it must exist, fail loudly.

## Readonly

- Fields of data types and parameters of array type are `readonly` by
  default: `readonly string[]`, `Readonly<Record<K, V>>`, `ReadonlyMap`,
  `ReadonlySet`. A function that takes a readonly array accepts both kinds
  and promises not to change the input.
- `readonly` is checked by the compiler only. State handed out to other
  modules that must not change is also frozen, or copied. `Object.freeze`
  does not stop `Map.set` or `Set.add`: hand out a copy (`new Map(map)`).
  The type `ReadonlyMap` protects at compile time only.
- `const` for every binding that is not reassigned.

## Interface or type

Follow the project. Without a convention: `interface` for the shape of an
object that other modules implement or extend, `type` for everything else,
which includes unions, tuples, function types and mapped types. An
`interface` can be merged by a second declaration of the same name, which
is wanted for augmenting a library and a surprise anywhere else.

Never use `{}`, `Object`, `Function` or the wrapper types `String`,
`Number`, `Boolean` as types. `{}` accepts every value except null and
undefined. Write `Record<string, unknown>`, `unknown`, or the real
signature.

## No enum

`erasableSyntaxOnly` refuses `enum`. An enum is code that exists at run
time under a name that looks like a type, a numeric enum accepts any value of
the type `number`, and a runtime that only strips types cannot run one. Use the
list and union of a closed set. When a name per member helps, use an object:

```ts
export const LogLevel = { Debug: "debug", Info: "info", Error: "error" } as const;
export type LogLevel = (typeof LogLevel)[keyof typeof LogLevel];
```

The same option refuses parameter properties
(`constructor(private readonly id: string)`). Declare the field and assign
it in the body.

## Derive, do not repeat

- A subset or a variation of a shape is derived: `Pick`, `Omit`, `Partial`,
  `Required`, `Parameters`, `ReturnType`, `Awaited`, an indexed access
  `User["id"]`. A second hand-written copy drifts.
- A type that a schema describes is inferred from the schema, so the
  parser and the type cannot disagree. The exception is the public type of
  a published package: declare it by hand, keep the schema library out of
  the declarations, and prove that both agree with a type test.
- Stop deriving when the result is harder to read than the plain type. A
  type that needs three utility types to state what could be five written
  lines is not a saving.

## Where a type lives

A type belongs to the module that owns its meaning, not to the module that
first needed it. A shared type that two layers use lives in the lower
layer or in a leaf module with no imports. A `types.ts` that collects
unrelated types of a whole package becomes a module that everything
imports.

## What not to build

- A generic parameter, an option or a variant that no caller uses today.
- A type that models a state the code never creates.
- A wrapper type around a library type "in case the library changes".
- Type-level computation where a plain union would do. See
  [functions-and-generics.md](functions-and-generics.md).
