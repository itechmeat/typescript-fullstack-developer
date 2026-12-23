# Zod 3 habits and changes inside Zod 4

Read this when code was written from memory, when a Zod 3 project is
upgraded, or when Zod is raised to a newer 4.x version. Memory of the Zod
API is mostly Zod 3: many of its forms still compile and do something
else, or nothing.

Script: `scripts/zod/legacy-scan.ts` finds the forms below by their text (its
rules are in `assets/zod/legacy-api.json`); the type check finds the refused
ones that hide behind another name.

## Contents

- Imports and versions
- Written from memory, refused or ignored
- Written from memory, deprecated
- Behaviour that changed silently
- Changes inside Zod 4 that matter
- Upgrading

## Imports and versions

| From memory | Now |
| --- | --- |
| `import { z } from "zod"` | Works. `import * as z from "zod"` is the documented form |
| `import { z } from "zod/v4"` | A permanent address for libraries; applications import `"zod"` |
| `"zod/v4-mini"` | `"zod/mini"` or the package `@zod/mini` |
| Zod 3 at the root | Zod 4 is the root since 4.0.0; Zod 3 is at `"zod/v3"` and gets only fixes |

## Written from memory, refused or ignored

| Zod 3 form | In Zod 4 | Write |
| --- | --- | --- |
| `z.string({ required_error, invalid_type_error })` | Compile error; ignored at run time | `z.string({ error: (issue) => (issue.input === undefined ? "Required" : "Must be text") })` |
| `errorMap: (issue, ctx) => ({ message })` | Gone | `error: (issue) => "..."`; return `undefined` to fall through |
| `result.error.errors` | `undefined` | `result.error.issues` |
| `z.string().ip()`, `.cidr()` | Gone | `z.ipv4()`, `z.ipv6()`, `z.cidrv4()`, `z.cidrv6()` |
| `z.record(valueSchema)` | Compile error | `z.record(z.string(), valueSchema)` |
| `.deepPartial()` method | Gone | `z.deepPartial(schema)` (Zod 4.5) |
| `.nonstrict()`, `z.ostring()` | Gone | `z.object(shape)`, `z.string().optional()` |
| `Schema.Enum.X`, `Schema.Values.X` | Gone | `Schema.enum.X`, `Schema.options` |
| `z.ZodString.create()` | Gone | `z.string()` |
| `z.function().args(...).returns(...)` | Gone; `z.function()` is no schema | `z.function({ input: [...], output }).implement(fn)` |
| `ctx.path` in `.superRefine` | `undefined` | `path` on the pushed issue |
| `ZodEffects` in types | Gone | `z.ZodPipe` for a transform; refinements live in the schema |
| `._def` | Deprecated getter | `.def`, and only in code that inspects schemas |
| `z.literal(Symbol(...))` | Compile error | `z.custom((value) => value === theSymbol)` |

## Written from memory, deprecated

| Deprecated | Write |
| --- | --- |
| `z.string().email()`, `.url()`, `.uuid()`, `.datetime()`, other formats as methods | `z.email()`, `z.url()`, `z.uuid()`, `z.iso.datetime()` |
| `z.nativeEnum(E)` | `z.enum(E)` |
| `{ message: "..." }` | `{ error: "..." }` or the string |
| `A.merge(B)` | `z.object({ ...A.shape, ...B.shape })`; `z.strictObject` or `z.looseObject` when B is one: `.merge` took the mode of B |
| `.passthrough()` | `z.looseObject(shape)` |
| `error.format()`, `error.flatten()`, `z.formatError` | `z.treeifyError`, `z.flattenError` |
| `error.addIssue()` | `error.issues.push(issue)` |
| `z.promise(s)` | `await` the value, then parse |
| `.isOptional()`, `.isNullable()` | `schema.safeParse(undefined).success` |
| `.strict()`, `.strip()`, `.superRefine()`, `.describe()` (not tagged, legacy) | `z.strictObject`, `z.object`, `.check()`, `.meta()` |
| `z.ZodTypeAny` (kept for compatibility) | `z.ZodType` |

## Behaviour that changed silently

These compile in both versions and parse differently. Tests that pass by
accident hide them.

1. **`.default()` short-circuits.** The default is returned as it is and
   must be of the output type. The Zod 3 behaviour (parse the default) is
   `.prefault()`.
2. **Defaults inside optional fields apply.** `{}` against
   `z.object({ a: z.string().default("t").optional() })` gives
   `{ a: "t" }`.
3. **`z.number()` refuses `Infinity`**; `.int()` and `z.int()` accept only
   safe integers; `.safe()` acts like `.int()`.
4. **`z.uuid()` is strict** about the variant bits; `z.guid()` accepts any
   8-4-4-4-12 hex.
5. **`z.base64url()` refuses padding.**
6. **`z.record(z.enum([...]), V)` requires every key**; the old partial
   meaning is `z.partialRecord`.
7. **`z.coerce.*` has `unknown` as input type**, and a missing key with a
   coerced schema fails.
8. **`.nonempty()` on arrays** no longer changes the type to a tuple;
   `z.tuple([z.string()], z.string())` does.
9. **Error precedence**: a schema's own error now wins over one passed to
   `parse`.
10. **An intersection whose two results cannot be merged** (two
    transforms that produce different values) throws a plain `Error`, not
    a `ZodError`. Plain type conflicts are still issues.

## Changes inside Zod 4 that matter

Checked on the versions named.

| Version | Change |
| --- | --- |
| 4.1 | Codecs: `z.codec`, `z.encode`, `z.decode` |
| 4.2 | `.brand<"X", "in" \| "out" \| "inout">()` |
| 4.4 | A key whose schema is `z.any()` or `z.unknown()` is required at run time |
| 4.5 | `z.compile`, `zod/compile`; `z.validate()`; `z.toZod`; `z.deepPartial`; `.exactPartial()`; `z.getDiscriminatedOption`; `z.input()` and `z.output()` as functions; cyclic input; symbol keys; `z.creditCard()` |
| 4.5 | `z.iso.datetime()` requires seconds; string length counts code points; a refinement on a strict object also runs when a key is unknown; `__proto__` always dropped; `z.ulid()`, `z.ipv6()`, `z.httpUrl()` stricter |
| 4.5 | A failed `safeParse` takes no stack trace; schemas use much less memory |
| 4.6 | The method `.validate()`; `z.instanceof(C).properties({...})`; `z.iban()`; `z.withParser()` |
| 4.6 | The error of a failed `safeParse` is built on first read of `.error`, so error maps run then |
| 4.6 | `z.emoji()` refuses component-only text such as `"123"`; numeric enum `.options` lose the reverse mapping; the email pattern changed text (same matches); chained bounds in JSON Schema combine correctly |
| 4.6 | Zod Mini is also published as `@zod/mini`, same version as `zod` |

## Upgrading

1. Raise the version to the one the registry gives
   (`bun pm view zod version`) and read the release notes of every minor
   version in between: Zod changes accepted input in minor releases.
2. Run the type check of the project. Removed forms are compile errors.
   Replace the refused and deprecated forms one by one and leave the structure
   of the schemas as it is: a reader compares old and new line by line.
3. Run `bun scripts/zod/legacy-scan.ts src` and fix the `removed` and
   `deprecated` findings.
4. Run the tests. A test that fails after the upgrade is a change in
   accepted input: decide whether the new behaviour is right (it usually
   is, the changes close soundness holes) before touching the test.
5. Run `scripts/zod/contract-diff.ts check` against the saved snapshots
   of shared and stored schemas. A Zod upgrade can change the published
   JSON Schema (a pattern, a bound) without a change of your code.
6. Stored data that the old version accepted and the new one refuses (a
   datetime without seconds, a non-RFC UUID) needs a data migration or a
   new stored version, not a looser schema for new writes.
