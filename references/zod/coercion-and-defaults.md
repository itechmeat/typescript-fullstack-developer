# Absent values, defaults and text that becomes a type

Read this when a field may be missing or null, when a field has a default,
or when text (a query, a form, an environment variable, a CSV cell)
becomes a number, a boolean or a date.

Templates: `templates/zod/env.ts`, `templates/zod/http-border.ts`
(`readQuery`).

## Contents

- Missing, undefined, null
- default, prefault, catch
- Coercion and its traps
- Text to a type without coercion
- Query strings and form data
- Mistakes agents make

## Missing, undefined, null

| Schema | Key missing | `undefined` | `null` | Output type |
| --- | --- | --- | --- | --- |
| `z.string()` | refused | refused | refused | `string` |
| `.optional()` | accepted | accepted | refused | `string \| undefined`, key optional |
| `.exactOptional()` | accepted | refused | refused | key optional, no `undefined` |
| `.nullable()` | refused | refused | accepted | `string \| null` |
| `.nullish()` | accepted | accepted | accepted | `string \| null \| undefined` |
| `.default("x")` | gives `"x"` | gives `"x"` | refused | `string`, key required |

Choose by where the value comes from:

1. **JSON from clients and services**: `null` and a missing key are two
   different statements. Accept what the contract says and nothing more.
   `.nullish()` everywhere hides contract mistakes.
2. **Database columns**: a nullable column arrives as `null`, never as a
   missing key. Use `.nullable()`, not `.optional()`.
3. **Forms**: an empty input arrives as `""`, which `.optional()` does not
   turn into "missing". `z.string().min(2).optional()` refuses `""`.
   Decide what an empty field means and say it in the schema, for example
   `z.union([z.literal(""), z.email()])` when empty is allowed.
4. **Model output**: providers that enforce a schema need every key
   present; use `.nullable()` for "no value".

## default, prefault, catch

1. **`.default(value)`** replaces `undefined` with `value` and stops: the
   value is not parsed, so it must already be of the output type. A
   default after a transform is the transformed value:
   `z.string().transform((s) => s.length).default(0)`.
2. **`.prefault(value)`** replaces `undefined` with `value` and then
   parses it, so checks and transforms run on it. Use it when the
   default is written in the input form:
   `z.string().trim().prefault("  x  ")` gives `"x"`;
   `.default("  x  ")` gives `"  x  "`.
3. **`.catch(value)`** replaces any failed value, not only a missing one,
   and reports no issue. It turns a bug in the data into a silent
   fallback. Use it only where a wrong value must never stop the program
   and the fallback is logged elsewhere, for example a display preference
   read from local storage. Never on input from users.

Facts checked on Zod 4.6.7:

- A default inside an optional field is applied:
  `z.object({ a: z.string().default("t").optional() }).parse({})` gives
  `{ a: "t" }` (a change from Zod 3).
- `.default([])` returns a new copy of the array on each parse, but only one
  level deep. Nested arrays and objects, a `Date`, and the value of `.catch()`
  are shared by all parses: what one request pushes into them, the next one
  reads. A function (`.default(() => ({ tags: [] }))`) is called on each
  parse; use it for every nested or changing value.
- Defaults apply only when decoding. `z.encode` with `undefined` for a
  field that has a default fails.
- In the input type a field with a default is optional; in the output
  type it is required. A client form typed with `z.input` may leave it
  out.

## Coercion and its traps

`z.coerce.*` runs a JavaScript constructor on the input before the check.
The input type becomes `unknown`. Checked on Zod 4.6.7:

| Input | `z.coerce.number()` | `z.coerce.boolean()` | `z.coerce.string()` | `z.coerce.date()` |
| --- | --- | --- | --- | --- |
| `""` | `0` | `false` | `""` | refused |
| `" "` | `0` | `true` | `" "` | refused |
| `"false"`, `"0"` | refused, `0` | `true`, `true` | as is | refused, midnight of 2000-01-01 in local time |
| `null` | `0` | `false` | `"null"` | the epoch, 1970-01-01 |
| `undefined` | refused | `false` | `"undefined"` | refused |
| `"0x10"`, `"1e3"` | `16`, `1000` | `true` | as is | refused |
| `[]` | `0` | `true` | `""` | refused |

Every cell that is not "refused" is a value the program accepts without
the sender meaning it. A blank form field becomes `0`; a flag set to
`"false"` turns a feature on; a `null` date becomes 1970 and `"0"` becomes
the year 2000.

A field with `z.coerce.*` in an object still fails when the key is
missing (Zod 4). Add `.default()` if missing is allowed.

Rules:

1. Never `z.coerce.boolean()` on text. Use `z.stringbool()`: it accepts
   `true/false, 1/0, yes/no, on/off, y/n, enabled/disabled` in any case
   and refuses everything else, including `""` and a missing key.
   `z.coerce.boolean()` reads `""`, and `undefined` given under the key, as
   `false` (run), so a plain exchange of the two stops a deployment that has
   `DEBUG=` or a schema fed with `{ DEBUG: process.env.DEBUG }`.
   Write `z.stringbool().default(false)`, which covers only the missing key, and drop
   empty values before the parse (rule 5). A repair of one variable
   leaves the schemas of the others as they are.
2. `z.coerce.number().int().min(1)` is acceptable, for a whole query number only:
   it refuses the `0` of an empty text, and OpenAPI shows an integer. Prefer the parse below.
3. Never `z.coerce.date()` on input from outside. Use `z.iso.datetime()`
   or `z.iso.date()` and, if a `Date` is needed, a codec
   ([refinements-transforms-codecs.md](refinements-transforms-codecs.md)).
4. `z.compile` does not compile `z.coerce` schemas.
5. An environment variable written as `NAME=` is `""` and not missing:
   `z.stringbool().default(false)` refuses it, and `z.coerce.number()` makes it 0
   (run). Drop the empty ones before the parse, as `templates/zod/env.ts` does,
   so that a deployment with `DEBUG=` still starts.

## Text to a type without coercion

Check the text first, then convert. Each step refuses what it does not
understand:

```ts
const intText = z.string().regex(z.regexes.integer).transform(Number).pipe(z.int());
const port = intText.pipe(z.int().min(1).max(65_535));
const flag = z.stringbool();
const when = z.iso.datetime({ offset: true });
```

`z.regexes.integer` is `/^-?\d+$/` and `z.regexes.number` is
`/^-?\d+(?:\.\d+)?$/`. When the value must also be written back as text
(a query string the client builds), use a codec instead of a transform,
so `z.encode` works.

## Query strings and form data

1. `Object.fromEntries(url.searchParams)` keeps only the last value of a
   repeated key. Build the object with `getAll` for the keys that are
   lists, as `readQuery` in `templates/zod/http-border.ts` does, so one
   `?tag=a` is still `["a"]`.
2. Every value is text. A number, a flag or a date needs the conversions
   above; a missing key is `undefined` and takes the default.
3. `FormData` gives `""` for an empty text input and a `File` for a file
   input. Validate files with `z.file()` and its `.max(bytes)` and
   `.mime([...])` checks. `.mime` reads only the type the sender declared: on
   a server, check the first bytes before the file is trusted or served.
4. Query and form schemas use `z.object` (strip): browsers and links add
   keys.

## Mistakes agents make

| Mistake | What happens | Instead |
| --- | --- | --- |
| `debug: z.coerce.boolean()` for an env variable | `DEBUG=false` turns debugging on | `z.stringbool().default(false)`, empty values dropped first |
| `page: z.coerce.number().default(1)` | `?page=` gives `0`, not 1 | a checked integer text with `.default(1)`, and a minimum |
| `.optional()` for a nullable database column | Every row with `NULL` fails | `.nullable()` |
| `.catch(default)` on user input | Bad input is accepted silently | Refuse it with an issue |
| `.default(value)` where the value needs the schema's trim or transform | The raw value is returned | `.prefault(value)` |
| `z.coerce.date()` on a body field | `null` becomes 1970-01-01 | `z.iso.datetime()` and a codec |
