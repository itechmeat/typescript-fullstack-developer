# Speed, compilation and bundle size

Read this when parsing shows up in a profile, when a schema is built in a
loop or a handler, when a browser bundle is too large, or when the type
checker is slow on schema files.

## Contents

- Measurements
- Build each schema once
- The cheap call for the job
- Compiled schemas
- Zod Mini for browser bundles
- Type-check cost
- Mistakes agents make

## Measurements

Measured on Zod 4.6.7 and Bun 1.5.0, one machine, a four-field object
(a UUID, a string with bounds, an array of strings, an integer). Read the
ratios, not the numbers.

| Operation | Time per call |
| --- | --- |
| `safeParse`, valid input, schema reused | about 0.37 µs |
| the same, schema built inside the call | about 27 µs |
| `safeParse`, valid input, `z.compile`d schema | about 0.07 µs |
| `safeParse`, invalid input, error not read | about 0.9 µs |
| `parse` in `try`, invalid input | about 2.3 µs |
| `validate`, invalid input | about 0.6 µs |

Bundles built with `bun build --minify`, gzip size:

| Bundle | Size |
| --- | --- |
| Zod, one two-field object parsed | about 24 KB |
| Zod Mini, the same | about 4.6 KB |
| Zod with `z.compile` used | about 32 KB |

## Build each schema once

Defining a schema allocates and links many objects; parsing with it is
cheap. A schema built inside a handler, a loop or a React render is built
again on every call, which costs about seventy times the parse.

1. Define schemas at module level.
2. A schema that depends on a parameter (a page of `T`, a limit from
   configuration) is built by a function called once at module level or
   at startup, and the result is kept.
3. Derived schemas (`.pick()`, `.partial()`, `.extend()`) are new schemas:
   derive them once at module level, not per request.

`scripts/zod/border-scan.ts` reports composed schemas built inside function
bodies, and any schema built and parsed with in one expression (rule
`schema-in-function`).

## The cheap call for the job

1. A yes or no with the value used as it is: `validate` (Zod 4.6). It
   stops at the first wrong type and builds no error.
2. A refusal that is common (filtering, routing, a fallback between
   formats): `safeParse`, and read `.error` only when it is used. Since
   Zod 4.5 a failed `safeParse` takes no stack trace, and since 4.6 it
   builds the error only when `.error` is read.
3. `parse` with `try` and `catch` is the slowest way to refuse; use it
   where a failure is a bug.

## Compiled schemas

`z.compile(schema)` (Zod 4.5 and newer) generates a flat validator with
`new Function` and returns a schema with the same methods, types, issues
and messages. Valid input takes the fast path; invalid input runs the
fast path and then the normal parser to build the issues.

1. Compile the final schema. Methods that derive a schema (`.refine`,
   `.extend`, `.optional`, `.meta`) return an uncompiled one, so
   `z.compile(x).refine(...)` is not compiled.
2. Some schemas are returned unchanged: anything async, `z.xor`, recursive
   schemas, `z.coerce`, checks with `when`, `.catch(fn)`. Inside an
   object, array, tuple, record or intersection only that child falls
   back; inside a union, the whole union does. `z.compile(schema, { strict: true })`
   throws `ZodCompileUnsupportedError` or `ZodCompileAsyncError` instead,
   to prove that a hot schema really compiled.
3. Encoding always uses the normal parser.
4. A Content Security Policy without `unsafe-eval` blocks `new Function`;
   the schema then stays uncompiled. Do not compile in the browser.
5. `import "zod/compile"` as the first import, or the preload
   `bun --preload zod/compile` (or `preload = ["zod/compile"]` in
   `bunfig.toml`), compiles every schema created after it on its first
   parse. Measured on the object above: about three times faster. It is
   for applications, never for a library.

Default: do not compile. Compile a server schema, or preload
`zod/compile` in a server, when a profile shows parsing as a real share of
the time. It changes no behaviour, but it adds code and a code generator
to the process.

## Zod Mini for browser bundles

Zod Mini (`zod/mini`, also the package `@zod/mini`) has the same schemas
as functions instead of methods, so a bundler can drop what is unused.

```ts
import * as z from "zod/mini";

const Login = z.object({
  email: z.email(),
  password: z.string().check(z.minLength(12)),
  remember: z.optional(z.boolean()),
});
```

1. Use it only in a browser bundle where size matters. On the server the
   size makes no difference; the methods of the full API are easier to
   read and write.
2. One bundle uses one of them. Importing both `zod` and `zod/mini` ships
   both.
3. Checks go into `.check(...)`: `z.minLength`, `z.maxLength`, `z.regex`,
   `z.gte`, `z.lte`, `z.refine`, `z.trim`, `z.toLowerCase`. Wrappers are
   functions: `z.optional(s)`, `z.nullable(s)`, `z._default(s, value)`,
   `z.pipe(a, b)`.
4. Zod Mini loads no locale: every message is "Invalid input" until
   `z.config(en())` with `en` from `zod/locales`.
5. Cyclic input in recursive schemas needs
   `z.config({ memoizer: z.memoizer() })` before the schemas are defined.
6. A schema shared with the server must be written in one of the two APIs.
   When the client uses Mini, write the contract module in Mini; the full
   `zod` on the server parses Mini schemas through the same core
   functions (`z.parse(schema, data)`).

## Type-check cost

1. Build objects with spread (`z.object({ ...A.shape, ...B.shape })`)
   rather than chains of `.extend()`. The documentation states that each
   chained `.extend()` makes type checking more expensive, growing
   quadratically.
2. A plain union is tried option by option at run time; a discriminated
   union looks the option up by its tag. For many object options, use the
   discriminated union.

## Mistakes agents make

| Mistake | What happens | Instead |
| --- | --- | --- |
| `const Body = z.object(...)` inside the route handler | Every request rebuilds the schema | Module level |
| `useMemo` or a component body that builds a schema | Rebuilt per render or per mount | Module level |
| `z.compile(Base).extend(...)` | The result is not compiled | Compile the final schema |
| Zod Mini on the server "for speed" | No speed gain, harder code | Full Zod on the server |
| `try { parse } catch` in a filter over many items | The slowest refusal path | `validate` or `safeParse` |
