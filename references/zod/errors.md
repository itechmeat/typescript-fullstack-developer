# Errors: messages, one API shape, forms and logs

Read this when a failed parse must become an API answer, a form message,
a log line or feedback to a model, or when messages must be customized or
translated.

Template: `templates/hono/error-body.ts` (issues to one error body).

## Contents

- What an error holds
- One error shape for an API
- Customizing messages
- Translation
- Forms
- Logs and feedback to a model
- Mistakes agents make

## What an error holds

A failed parse gives a `ZodError` with `issues`, a list of objects with:

- `code`: one of `invalid_type`, `too_big`, `too_small`, `invalid_format`,
  `not_multiple_of`, `unrecognized_keys`, `invalid_union`, `invalid_key`,
  `invalid_element`, `invalid_value`, `custom`;
- `path`: the keys and indexes to the value, `[]` for the root;
- `message`: a human-readable text;
- fields of the code: `expected`, `minimum`, `maximum`, `inclusive`,
  `origin`, `format`, `keys`, `values`.

Facts checked on Zod 4.6.7:

1. Issues carry no `input` by default, so a password or a token does not
   end up in an error. `reportInput: true` in the parse options adds it.
   Use that in a local test at most.
2. Messages do not repeat the input either: "Invalid input: expected
   string, received number", "Invalid option: expected one of ...".
3. The errors of both `parse` and `safeParse` are instances of `Error` and
   of `z.ZodError`. Their `message` is the issues as indented JSON: fine
   for a log, never for a user.
4. Error formatting functions are top-level: `z.flattenError`,
   `z.treeifyError`, `z.prettifyError`. The methods `error.flatten()` and
   `error.format()` and the function `z.formatError` are deprecated;
   `error.errors` does not exist in Zod 4.

## One error shape for an API

The topic `hono` owns the error shape of the API and its codes:
[../hono/errors.md](../hono/errors.md), "One error shape".
`invalidInput(target, error.issues)` of `templates/hono/error-body.ts` is the only
mapping from issues to that shape; it imports neither Zod nor Hono. What it
needs to know about issues:

1. `path` is an array of keys, not text: joined with dots, `["a.b"]` and
   `["a", "b"]` become the same field.
2. `unrecognized_keys` is one issue for all unknown keys of an object. Its
   `path` is the object and the names are in `keys`.
3. A parse reports every bad item of an array, so the number of issues grows
   with the input.

A `ZodError` that reaches the global error handler did not come from an
input border (those use `safeParse`). It came from parsing data the program
produced itself with `parse`, so it is a bug: answer 500 and log it, never 400.

## Customizing messages

Every factory and check takes `error`: a string, or a function of the
issue that returns a string or `undefined` to fall through.

```ts
z.string({ error: (issue) => (issue.input === undefined ? "Required" : "Must be text") });
z.string().min(8, "At least 8 characters");
z.string().min(8, { error: (issue) => `At least ${issue.minimum} characters` });
```

Precedence, first match wins (checked on Zod 4.6.7):

1. the `error` of the failed check (`.min(8, "...")`);
2. the `error` of the schema (`z.string("...")`), which also covers its
   checks that have none;
3. the `error` passed to `parse` or `safeParse` in the options;
4. the global `customError` set with `z.config`;
5. the locale.

The error map function sees `issue.input`, even though the issue that
comes out does not keep it. Use that to tell "missing" from "wrong type",
the job of the removed `required_error` and `invalid_type_error`.

Since Zod 4.6 the error of a failed `safeParse` is built when `.error` is
first read, so error maps run then, not during the parse.

## Translation

1. Zod loads English by default; Zod Mini loads no locale and every
   message is "Invalid input" until `z.config(en())` or another locale is
   set. Locales are `z.locales.<code>()`, for example `z.locales.de()`.
2. `z.config` is global to the process. A server that answers in the
   language of each request must not switch it per request: two requests
   in flight would get each other's language.
3. Translate at the edge instead. The issue `code` is the key and the
   other fields are the values: `t(issue.code, issue)`. A browser
   application with one language at a time may set the locale with
   `z.config` once.

## Forms

1. Share the schema between the form and the server, so both refuse the
   same values ([shared-and-stored.md](shared-and-stored.md)). Type the
   form values with `z.input`.
2. For a flat form, `z.flattenError(error)` gives `formErrors` (issues at
   the root, such as a cross-field rule without a path) and `fieldErrors`
   keyed by the first path segment. Deeper paths fold into their top
   field, which is right for a flat form and wrong for a nested one.
3. For nested forms and arrays of rows, `z.treeifyError(error)` mirrors
   the shape: `errors` at each node, `properties` for keys, `items` for
   indexes. Read it with optional chaining.
4. Point a cross-field rule at a field with `path`, or it lands in
   `formErrors`.

## Logs and feedback to a model

`z.prettifyError(error)` gives one line per issue with its path:

```
✖ Invalid input: expected string, received number
  → at username
✖ Invalid input: expected number, received string
  → at favoriteNumbers[1]
```

Use it in logs, command-line tools and as retry feedback to a language
model (`templates/zod/model-output.ts`). In a log, add the request id and
the border name; never add the input.

## Mistakes agents make

| Mistake | What happens | Instead |
| --- | --- | --- |
| `res.status(400).json(error)` or `error.message` to the client | The client gets a JSON string of internals, a different shape per endpoint | `invalidInput(target, error.issues)` in the error shape of the API |
| `reportInput: true` left in production code | Passwords and tokens in logs and responses | Remove it; `scripts/zod/border-scan.ts` finds it |
| `z.config(locale)` per request | Requests get each other's language | Translate at render time by issue code |
| `error.errors`, `error.format()`, `error.flatten()` | `undefined`, or deprecated API | `error.issues`, `z.treeifyError`, `z.flattenError` |
| `required_error` / `invalid_type_error` | A compile error; at run time ignored | An `error` function that checks `issue.input === undefined` |
| A global handler answering 400 to every `ZodError` | Bugs in internal data look like client mistakes | 400 only from border code; 500 from the handler |
