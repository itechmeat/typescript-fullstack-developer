# Zod: overview and workflow

Read this file first for any work that defines, changes or reviews a Zod
schema, or that moves data across a border of the program. It gives the
rules that always hold and says which other file of the folder a task
needs.

This topic is Zod as a tool: schemas, parsing, types, errors, JSON Schema.
How a border value gets its type in general is in the topic `typescript`;
the HTTP framework, the runtime and the test runner are topics of their
own.

## Contents

- Versions
- When the topic applies
- Rules that always apply
- The workflow
- Vocabulary
- Where to read more
- Tools of this topic

## Versions

Written for Zod 4.6 and checked against Zod 4.6.7 (released 2026-10-12),
TypeScript 7.1.2 and Bun 1.5.0. Facts that changed inside Zod 4 name the
minor version.

- Install with `bun add zod` and pin the version the registry gives
  (`bun pm view zod version`). Never write the version from memory: Zod 4
  changed behaviour in minor releases (4.4, 4.5, 4.6).
- Import with `import * as z from "zod"`. The subpaths `zod/v4` and
  `zod/v4/core` are permanent addresses for libraries, not for
  applications. Zod Mini is `zod/mini`, or the package `@zod/mini`, which
  has the same version as `zod`.
- Memory of the Zod API is often Zod 3. Before using an API, read the
  installed declarations in `node_modules/zod`, or run
  `scripts/zod/legacy-scan.ts`. The changes are listed in
  [migration.md](migration.md).

## When the topic applies

1. A value enters the program from outside: an HTTP body, a query, a
   header, an environment variable, a file, a database row, a message from
   a queue or a socket, a response of another service, the output of a
   language model.
2. A value leaves the program and others depend on its shape: an HTTP
   response, a stored document, a message, a JSON Schema for a client or a
   model.
3. A schema is shared by the server and the client, or stored data needs a
   new shape.
4. A Zod error must become an API answer, a form message or a log line.

## Rules that always apply

1. **One schema per border, at the border.** Data from outside is
   `unknown` until a schema parses it, in the module that receives it.
   Inside, code trusts the type and does not check again. A cast on
   outside data (`as User`) is the failure this prevents: the type says
   one thing, the data another, and the error shows up far away.
   [borders.md](borders.md).
2. **`safeParse` where a refusal is expected, `parse` where it is a bug.**
   Input from users and other systems is refused routinely, so the result
   is a value, not an exception. Data the program wrote itself, and
   startup configuration, may throw. [borders.md](borders.md).
3. **Types come from the schema.** Use `z.output` for the parsed value and
   `z.input` for what is sent. Do not write a second type by hand next to
   the schema: it drifts. When a type must be written by hand (a published
   contract), prove it equal with `z.toZod`.
   [types-and-inference.md](types-and-inference.md).
4. **Choose the object mode on purpose.** `z.object` drops unknown keys,
   `z.strictObject` refuses them, `z.looseObject` keeps them. The default
   for each border is in [objects-and-unions.md](objects-and-unions.md).
5. **No `z.coerce` on text you can parse exactly.** `z.coerce.number()`
   reads `""` as `0`, `z.coerce.boolean()` reads `"false"` as `true`.
   Use `z.stringbool()` and a pipe from a checked string.
   [coercion-and-defaults.md](coercion-and-defaults.md).
6. **Refinements and transforms never throw.** A thrown error escapes
   `safeParse` and becomes a 500. Report a problem as an issue.
   [refinements-transforms-codecs.md](refinements-transforms-codecs.md).
7. **One error shape per API, and no input in it.** Issues become one body
   with a path, a code and a message. Never set `reportInput: true`
   outside a test: inputs include passwords and tokens.
   [errors.md](errors.md).
8. **Define a schema once, at module level.** A schema built inside a
   function is rebuilt on every call; measured on Zod 4.6.7, that is about
   seventy times slower than reusing it.
   [performance-and-bundles.md](performance-and-bundles.md).
9. **Stored data is versioned.** Old shapes keep their schemas; reading
   upgrades, writing writes the latest. [shared-and-stored.md](shared-and-stored.md).

## The workflow

```
- [ ] 1. Name the border and its direction (in, out or both)
- [ ] 2. Pick the object mode and the parse call for that border (borders.md)
- [ ] 3. Write the schema at module level; derive the types from it
- [ ] 4. Write the failure path: the error shape, the status, the log line
- [ ] 5. Test a valid value, each near miss, and the error shape
- [ ] 6. Shared or stored schema: run scripts/zod/contract-diff.ts against the saved snapshot
- [ ] 7. Run scripts/zod/border-scan.ts and scripts/zod/legacy-scan.ts on the changed folders
```

## Vocabulary

- **Border**: a place where data enters or leaves the program.
- **Schema**: a Zod value that describes and parses one shape.
- **Parse**: check a value and return the typed output, or fail.
- **Issue**: one problem found by a parse: `code`, `path`, `message`.
- **Input side, output side**: what a schema accepts (`z.input`) and what
  it returns (`z.output`). They differ when a schema has a default, a
  transform, a coercion or a codec.
- **Wire form**: the input side of a schema whose value travels as JSON.
- **Codec**: a schema that converts in both directions (`decode`,
  `encode`).
- **Strip, strict, loose**: the three ways an object treats unknown keys.

## Where to read more

| Task | Read |
| --- | --- |
| Where to parse, `parse` or `safeParse` or `validate`, each border | [borders.md](borders.md) |
| `z.infer`, `z.input`, `z.output`, hand-written types, brands, functions that take schemas | [types-and-inference.md](types-and-inference.md) |
| Objects, records, unions, discriminated unions, enums, recursion | [objects-and-unions.md](objects-and-unions.md) |
| Optional, nullable, default, prefault, catch, coercion, query and form data | [coercion-and-defaults.md](coercion-and-defaults.md) |
| Refine, check, transform, pipe, preprocess, codecs | [refinements-transforms-codecs.md](refinements-transforms-codecs.md) |
| Messages, locales, issues to an API error, forms, logs | [errors.md](errors.md) |
| Schemas shared by server and client, versioned stored data | [shared-and-stored.md](shared-and-stored.md) |
| Speed, `z.compile`, `validate`, Zod Mini, type-check cost | [performance-and-bundles.md](performance-and-bundles.md) |
| JSON Schema export, metadata, registries, model output | [json-schema-and-metadata.md](json-schema-and-metadata.md) |
| Code written from memory of Zod 3, upgrades | [migration.md](migration.md) |

## Tools of this topic

| File | Use |
| --- | --- |
| `templates/zod/env.ts` | Environment variables as one schema, read once; test `templates/zod/env.test.ts` |
| `templates/zod/http-border.ts` | Read a JSON body or a query, encode a response; needs `templates/hono/error-body.ts` beside it; test `templates/zod/http-border.test.ts` |
| `templates/zod/contract.ts` | A contract module shared by server and client, with a codec, a brand and a `z.toZod` proof; test `templates/zod/contract.test.ts` |
| `templates/zod/stored.ts` | Versioned stored documents with an upgrade chain; test `templates/zod/stored.test.ts` |
| `templates/zod/model-output.ts` | One schema for the JSON Schema sent to a model and the parse of its answer; test `templates/zod/model-output.test.ts` |
| `scripts/zod/border-scan.ts` | Lists outside data typed by a cast, environment reads outside the env module, coercion traps, `reportInput`, schemas built per call |
| `scripts/zod/legacy-scan.ts` | Lists removed, deprecated and legacy Zod API; rules in `assets/zod/legacy-api.json` |
| `scripts/zod/contract-diff.ts` | Saves the wire form of exported schemas and reports changes that break old data or old readers |
