# Refinements, transforms and codecs

Read this when a rule is not a built-in check, when the parsed value must
differ from the input, or when a value must travel as JSON and come back
(dates, big numbers, bytes).

Template: `templates/zod/contract.ts` (a codec for dates on the wire).

## Contents

- Which tool for which job
- Refinements
- Several issues from one check
- Rules across fields
- Transforms and pipes
- Codecs
- Codecs worth copying
- Mistakes agents make

## Which tool for which job

| Job | Tool | Changes the type |
| --- | --- | --- |
| A rule the built-in checks cannot say | `.refine(fn, params)` | no |
| Several issues from one rule, or custom codes | `.check((ctx) => ...)` | no |
| Normalize without changing the type (trim, case) | `.trim()`, `.toLowerCase()`, `.overwrite(fn)` | no |
| Turn a checked value into another one, one way | `.transform(fn)` or `.pipe(next)` | yes |
| Change raw input before any check | `z.preprocess(fn, schema)` | yes |
| Convert both ways (decode and encode) | `z.codec(input, output, { decode, encode })` | yes |

Prefer a built-in check (`.min`, `.regex`, `z.email()`, `z.stringFormat`)
over a refinement: it produces a specific issue code, it appears in JSON
Schema, and `z.compile` can compile it. A refinement appears nowhere in
JSON Schema.

## Refinements

```ts
const Username = z
  .string()
  .min(3)
  .refine((name) => !RESERVED.has(name.toLowerCase()), { error: "This name is reserved" });
```

1. The function returns a boolean. It must not throw: on Zod 4.6.7 an
   exception inside a refinement passes through `safeParse` uncaught and
   becomes a 500 instead of a 400.
2. Refinements run after the type is right. After a type error (a number
   where a string was expected) they are skipped. After a failed check
   such as `.min(5)` they still run, so the function must not assume the
   checks passed.
3. `abort: true` stops the remaining checks of the schema when this one
   fails. Use it when later checks would only repeat the problem.
4. An `async` function makes the whole schema async:
   [borders.md](borders.md) has the consequences. Keep database lookups
   out of schemas.
5. The second argument is `{ error: "..." }` or the message string;
   `message:` is deprecated.

`z.stringFormat("slug", /^[a-z0-9-]+$/)` defines a named string format
with the issue code `invalid_format` and `format: "slug"`, which reads
better in an API error than a `custom` issue.

## Several issues from one check

`.check()` receives a context; push issues to it. The documentation names
it as the replacement of `.superRefine()`, which still works.

```ts
const Tags = z.array(z.string()).check((ctx) => {
  const seen = new Set<string>();
  ctx.value.forEach((tag, index) => {
    if (seen.has(tag)) ctx.issues.push({ code: "custom", message: "Duplicate tag", input: tag, path: [index] });
    seen.add(tag);
  });
});
```

The refinement context has no `path` property in Zod 4; set `path` on the
issue instead.

## Rules across fields

Put the rule on the object that holds both fields and point the issue at
the field the user must change:

```ts
const Signup = z
  .object({ password: z.string().min(12), confirm: z.string(), name: z.string() })
  .refine((form) => form.password === form.confirm, { error: "Passwords differ", path: ["confirm"] });
```

The rule does not run while any field of the object has a type error,
even an unrelated one, so the user fixes `name` first and only then learns
about the password. `when` decides it instead: run the rule when the
fields it reads are valid.

```ts
.refine((form) => form.password === form.confirm, {
  error: "Passwords differ",
  path: ["confirm"],
  when: (payload) => PasswordPair.safeParse(payload.value).success,
});
```

Here `PasswordPair` is the object with just those two fields, defined once
at module level. A refinement on an object blocks `.pick()`, `.omit()`
and `.partial()` on it, so compose first and refine last.

## Transforms and pipes

```ts
const Slug = z.string().trim().toLowerCase().transform((text) => text.replaceAll(/\s+/g, "-"));
const Count = z.string().regex(z.regexes.integer).transform(Number).pipe(z.int().min(0));
```

1. `.transform(fn)` runs after the checks of the schema it is attached to
   and changes the output type. To refuse inside a transform, push an
   issue to the context and return `z.NEVER`.
2. `.pipe(schema)` passes the output on to another schema, which checks
   it. A transform followed by a pipe is how text becomes a checked
   number.
3. `z.preprocess(fn, schema)` runs before any check, on raw input of type
   `unknown`. Use it rarely: the function must cope with any value.
4. A schema with `.transform()` cannot encode. `z.encode` on it throws a
   plain `Error` ("Encountered unidirectional transform during encode"),
   not a `ZodError`. Shared and stored schemas use codecs instead.
5. `.trim()`, `.toLowerCase()`, `.toUpperCase()`, `.normalize()` and
   `.overwrite(fn)` keep the type and run in both directions.

## Codecs

A codec is a schema with two functions: `decode` from the input schema's
output to the output schema's input, and `encode` back. It is available
since Zod 4.1.

```ts
const IsoDateTime = z.codec(z.iso.datetime(), z.date(), {
  decode: (text) => new Date(text),
  encode: (date) => date.toISOString(),
});

z.decode(IsoDateTime, "2026-01-15T10:30:00.000Z"); // Date
z.encode(IsoDateTime, new Date());                  // string
```

1. `parse` and `decode` do the same at run time; `z.decode(schema, x)`
   requires `x` to have the input type, `parse` takes `unknown`. Use
   `parse` at borders and `decode` where the value is typed already.
2. Codecs nest: an object with a codec field decodes and encodes as a
   whole. `z.input(schema)` and `z.output(schema)` (Zod 4.5) give a schema
   of just one side, for example to check an already decoded object.
3. Checks run in both directions: a refinement on a codec also checks the
   value being encoded.
4. Defaults, prefaults and `.catch()` apply only when decoding.
5. `z.invertCodec(codec)` swaps the directions of one codec, not of the
   codecs nested inside another schema.
6. Every codec function has safe and async forms: `safeDecode`,
   `safeEncode`, `decodeAsync`, `encodeAsync` and their safe async forms.
7. `z.stringbool()` is a codec: it encodes `true` as the first truthy
   word (`"true"` by default).

## Codecs worth copying

Zod does not export ready codecs; its documentation lists tested ones to
copy into the project. The useful ones: ISO text to `Date`
(`isoDatetimeToDate`), epoch seconds or milliseconds to `Date`, integer
text to `number` (`stringToInt`), text to `bigint`, JSON text to a checked
value (`json(schema)`), base64 or hex to `Uint8Array`, text to `URL`. Copy
the one needed into the contract module, with a round-trip test.

## Mistakes agents make

| Mistake | What happens | Instead |
| --- | --- | --- |
| `throw new Error()` in a refinement | The exception escapes `safeParse`; a 500 instead of a 400 | Return `false`, or push an issue |
| `.transform((s) => new Date(s))` in a shared response schema | The server cannot encode the response | A codec |
| A refinement that reads `value.length` and assumes `.min()` passed | It runs anyway and may report a second, confusing issue | Make the function safe for any value of the type |
| A password match rule that never fires | Another field has a type error | `when` |
| A refinement for a format | A `custom` issue and nothing in JSON Schema | `z.stringFormat` or a built-in format |
| `ctx.path` in `.superRefine` | `undefined` in Zod 4 | `path` on the pushed issue |
