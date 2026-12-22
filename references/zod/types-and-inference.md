# Types from schemas

Read this when a type is derived from a schema, when a type must be
written by hand next to a schema, when ids need a brand, or when a
function takes a schema as an argument.

Template: `templates/zod/contract.ts` (input and output types, a brand, a
`z.toZod` proof).

## Contents

- The schema is the source of the type
- Input side and output side
- Optional keys under exactOptionalPropertyTypes
- A type written by hand: prove it equal
- Branded types
- Read-only values
- Functions that take a schema
- Publishing a library that takes schemas

## The schema is the source of the type

Give the schema and its type the same name. TypeScript keeps values and
types apart, so the pair reads as one thing:

```ts
export const User = z.object({ id: z.uuid(), name: z.string() });
export type User = z.output<typeof User>;
```

`z.infer<typeof S>` is the same as `z.output<typeof S>`. In a file that
also uses `z.input`, write `z.output` so the side is visible.

A second, hand-written type with the same fields is the mistake to avoid:
the schema changes, the type does not, and the compiler sees no problem
because nothing ties them together.

## Input side and output side

The two sides differ whenever the schema changes the value:

| Schema | `z.input` | `z.output` |
| --- | --- | --- |
| `z.number().default(1)` in an object | key optional | key required |
| `z.string().transform((s) => s.length)` | `string` | `number` |
| a codec from ISO text to `Date` | `string` | `Date` |
| `z.coerce.number()` | `unknown` | `number` |
| `z.preprocess(fn, z.string())` | `unknown`, or the type of `fn`'s parameter when it is annotated | `string` |
| `z.string().brand<"Id">()` | `string` | `string & z.$brand<"Id">` |

Use `z.input` for what a caller sends: form values, the body a client
builds, the wire form of a response. Use `z.output` for what code works
with after the parse. A client that types its request body with
`z.output` is forced to fill fields that have defaults.

## Optional keys under exactOptionalPropertyTypes

The strict configuration of this skill sets `exactOptionalPropertyTypes`.
Under it, Zod has two optional forms (checked on Zod 4.6.7):

| Schema | Inferred | Accepts `{ k: undefined }` |
| --- | --- | --- |
| `z.string().optional()` | `k?: string \| undefined` | yes |
| `z.string().exactOptional()` | `k?: string` | no |

`.exactPartial()` makes every key of an object exact-optional (Zod 4.5 and
newer). Use `.optional()` at borders, where JSON and forms produce
`undefined` freely, and `.exactOptional()` where a hand-written type says
`k?: T` and must match.

## A type written by hand: prove it equal

Infer by default. Write the type by hand only when it must exist apart
from Zod:

1. It is part of a published contract and must read well in declaration
   files and documentation.
2. It comes first: a generated client, a database model, an interface
   from a package the project does not own.
3. A domain layer must not import Zod.

Then prove the schema matches it, with `z.toZod` (Zod 4.5 and newer):

```ts
interface NewUser { email: string; name: string; nick?: string }

export const NewUser = z.toZod<NewUser>()(
  z.object({ email: z.email(), name: z.string(), nick: z.string().exactOptional() }),
);
```

`z.toZod<T>()(schema)` returns the schema unchanged and fails to compile
when the output type is not exactly `T`: an extra key, a missing optional
key, a different type. `schema satisfies z.ZodType<T>` checks only
assignability: an extra key and `z.any()` pass it. The check covers the
output side only.

## Branded types

A brand makes a parsed value a different type from the plain one, so a
`UserId` cannot be passed where an `OrderId` is expected and a raw string
cannot be passed at all:

```ts
export const UserId = z.uuid().brand<"UserId">();
export type UserId = z.output<typeof UserId>;
```

1. The brand exists only in types. The value at run time is the plain
   string.
2. Only the output side is branded by default. `brand<"UserId", "inout">()`
   brands both sides, `"in"` only the input (Zod 4.2 and newer).
3. The only way to get a `UserId` is a parse. In tests, parse a literal
   (`UserId.parse(crypto.randomUUID())`) instead of casting a string: a
   cast in a test hides the same mistakes it hides in code.
4. Brand ids and units that are easy to swap. Do not brand every string:
   each brand adds a parse at every place a value is created.

## Read-only values

`.readonly()` makes the type read-only and freezes the parsed value with
`Object.freeze` (one level deep; nested objects need their own
`.readonly()`). Writing to it throws a `TypeError` at run time. Use it for
configuration and other values that must not change after the parse.

## Functions that take a schema

Constrain the parameter to the schema class, not to the output type:

```ts
function parseWith<S extends z.ZodType>(schema: S, data: unknown): z.output<S> {
  return schema.parse(data);
}
```

`schema: z.ZodType<T>` loses the subclass (an object schema becomes a
plain `ZodType`) and makes TypeScript infer `T` badly. To accept only
object schemas, use `S extends z.ZodObject`; only string outputs,
`S extends z.ZodType<string>`. `z.ZodTypeAny` is a leftover of Zod 3;
write `z.ZodType`.

## Publishing a library that takes schemas

This is for a package other projects install, not for application code.

1. If the library only validates and does not inspect schemas, accept any
   Standard Schema instead of Zod: Zod schemas carry the `~standard`
   property, and so do the schemas of other libraries.
2. If it needs Zod, put `"zod": "^4.0.0"` in `peerDependencies` and in
   `devDependencies`, and import from `zod/v4/core` only. That subpath
   works for schemas built with both `zod` and `zod/mini`.
3. Core schemas have no methods. Parse with the functions
   `core.parse(schema, data)` and `core.safeParse(schema, data)`, and type
   parameters as `S extends core.$ZodType` with `core.output<S>`.
