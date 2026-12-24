# Borders: where to parse and with which call

Read this when data enters or leaves the program, or when choosing between
`parse`, `safeParse` and `validate`.

Templates: `templates/zod/http-border.ts`, `templates/zod/env.ts`,
`templates/zod/model-output.ts`.

## Contents

- One schema per border
- The borders and their defaults
- parse, safeParse, validate
- Async schemas
- Inside the border
- Mistakes agents make

## One schema per border

A border is the one place where a value from outside gets its type. Put
the schema in the module that receives the data and parse there, before
anything else reads the value. Three reasons:

1. A cast (`as User`, `.json<User>()`) gives a type and no check. The code
   then trusts a shape that was never seen, and the failure appears later,
   in a place that has nothing to do with the cause.
2. One parse at the border means no checks inside. Code that checks the
   same thing again in five places has five chances to disagree.
3. The error is produced where the context is known: which request, which
   file, which message. That is where it can be answered well.

`scripts/zod/border-scan.ts` lists casts on outside data and environment
reads outside the env module. The whole environment given to a schema
(`Settings.parse(process.env)`) or to a function of the env module is allowed.
The five constants that Vite writes into the
bundle (`import.meta.env.BASE_URL`, `DEV`, `PROD`, `MODE`, `SSR`) are no
settings, so they are allowed everywhere.

## The borders and their defaults

| Border | Schema mode | Call | Why |
| --- | --- | --- | --- |
| HTTP request body | `z.strictObject` | `safeParseAsync` | An unknown field is a client bug or an attack; say so. Refusal is routine |
| HTTP query and path | `z.object` | `safeParse` | Links carry extra keys (tracking, caches) that must not fail a request |
| HTTP response, sent | the response schema | `z.encode` | The server must never answer outside its contract; a failure is a 500 |
| HTTP response, read by a client | `z.object` | `safeParse` | A newer server may add fields; an older client must keep working |
| Another service's response | `z.object` | `safeParse` | Same reason; a failure is a 502 with the issues logged |
| Environment variables | `z.object` | `safeParse` once at startup, then throw | The environment holds many unrelated variables; a bad setting must stop the start |
| Configuration file | `z.strictObject` | `safeParse`, then throw | A misspelled key must fail, not silently fall back to the default |
| Database row from raw SQL, JSON column | `z.object` | `parse` | The program wrote it; a failure is a bug or a missed migration |
| Stored document (file, cache, local storage) | versioned union | `parse` | See [shared-and-stored.md](shared-and-stored.md) |
| Queue or socket message | `z.object`, versioned | `safeParse` | Producers and consumers are deployed separately; a bad message goes to a dead letter, it does not crash the consumer |
| Language model output | `z.strictObject` | `safeParse` | Output is untrusted; a failure feeds one retry. See [json-schema-and-metadata.md](json-schema-and-metadata.md) |

**A border that is in use already** has senders and files that pass today.
`z.strictObject` refuses the ones with an extra key, and nobody asked for
that. Take `z.object` there, and name strict mode in the report.

**A file that people edit by hand** fails in two ways: `JSON.parse` throws
before the schema runs, and a value is wrong. Catch both. The message names
the file and every bad field (`z.prettifyError(result.error)`).

`z.looseObject` is for one case: a value that is passed on untouched, such
as a proxy or a webhook relay, where dropping keys would lose data.

Rows that come typed from a query builder that derives its types from the
database schema are not parsed again row by row; the builder is the
border. JSON columns and raw SQL are not covered by it and are parsed.

## parse, safeParse, validate

| Call | Returns | Use when |
| --- | --- | --- |
| `schema.safeParse(x)` | `{ success: true, data }` or `{ success: false, error }` | A refusal is an expected outcome: every input from a user or another system |
| `schema.parse(x)` | the output, or throws `ZodError` | A failure is a bug: data the program wrote, startup configuration, tests |
| `schema.validate(x)` / `z.validate(schema, x)` | `boolean`, a type guard on the input type | Only a yes or no is needed and the value is used as it is (Zod 4.6; the function since 4.5) |

Facts that matter, checked on Zod 4.6.7:

1. `safeParse` returns a failure for invalid data, but an exception thrown
   inside a refinement or a transform passes straight through it. That is
   why refinements return false instead of throwing.
2. The error of a failed `safeParse` is built when `result.error` is first
   read (Zod 4.6). Error maps and `z.config` settings in force at that
   moment decide the messages, not those at parse time.
3. On invalid input, `safeParse` without reading the error is several
   times cheaper than `parse` inside `try`, and `validate` is cheaper still
   because it builds no error and stops at the first wrong type (a failed
   check or refinement does not stop it). Measured on one machine with a
   four-field object: about 0.9 microseconds, 2.3 and 0.6.
4. `validate` returns no data. A default, a transform, a trim or a codec is
   not applied, and unknown keys are not stripped. When the value is used
   afterwards, use `safeParse` and its `data`.
5. Both `parse` and `safeParse` return a new value: objects are rebuilt,
   so `z.object` drops unknown keys. `z.instanceof(...)` returns the input
   itself, so a class instance keeps its prototype.

## Async schemas

A schema with an `async` refinement, transform or codec function must be
parsed with `parseAsync` or `safeParseAsync`. A synchronous call on it
throws an error (not a `ZodError`) even from `safeParse`. Prefer to keep
I/O out of schemas: check that a user exists in the handler, after the
parse, where the error can be a 404 or a 409 instead of a validation
issue. Use `safeParseAsync` in generic border code, as `readJson` of the
template does, so a schema that later becomes async does not break the border.

## Inside the border

1. Pass the parsed value on with its inferred type. Do not parse it again
   in the next function, and do not wrap internal functions in
   `z.function()`: their arguments are already typed.
2. A value built inside the program from typed parts needs no schema.
3. When a value leaves (a response, a stored document, a message), check
   it with its schema on the way out: `z.encode(schema, value)` for a
   schema with codecs, `parse` otherwise. A failure on the way out is a
   bug of this program and is answered as one (500, an alert), never sent.

## Mistakes agents make

| Mistake | What happens | Instead |
| --- | --- | --- |
| `const body = (await req.json()) as Input` | Wrong data travels deep with a correct-looking type | `readJson` of `templates/zod/http-border.ts`, or `validate()` in Hono: a body that is no JSON makes `req.json()` throw before Zod runs, and needs its own 400 |
| `process.env.PORT` read in a handler | A missing setting fails on the first request, not at startup | One env schema read once (`templates/zod/env.ts`) |
| `try { schema.parse(input) } catch` for user input | Slower failures, and other exceptions are caught by the same block | `safeParse` and a branch on `success` |
| Parsing the same value in every layer | Checks drift apart; extra cost | Parse once at the border, pass the typed value |
| Sending an object without checking it | A field leaks (a password hash) or a contract breaks | Encode or parse with the response schema |
| `validate` followed by use of the value as the output type | Defaults and transforms were never applied | `safeParse` and `result.data` |
