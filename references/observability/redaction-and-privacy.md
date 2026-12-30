# Redaction and privacy

Read this when deciding what may leave the process, when changing
`redact.ts`, or when a secret was found in a log. Checked with the laws in
`templates/observability/server/src/redact.test.ts`.

## Contents

- Two walls
- What never leaves
- Why not a list of paths
- What the redaction does
- The laws
- Adding a name or a shape
- The other ways out
- How long it is kept
- After a leak
- Errors and fixes

## Two walls

1. **The first wall is the call.** Name the two or three fields that
   somebody will search by. Never pass an object because it is at hand: it
   grows, and next month it has a token.
2. **The second wall is `redact.ts`.** Every line passes it. It catches the
   mistake at the first wall, not the plan.

"Log the whole request" is asked for when a fault cannot be found. What finds it
is the route, the status, the code of the error, the ids, the names of the headers, the
content type and the size of the body, and the names and types of its fields with those that
failed validation. The message of the error only when it is constant: the one of a failed
query holds the parameters. Log these, and say what was left out and why. A list of
removed keys is not enough: the name, the email, the phone and the address of a person
stay in the line, and so does each header nobody thought of.

A password in the middle of a sentence passes both. It has no name and no
shape. So no message is built from input: a constant message, and ids in the
context.

## What never leaves

| Kind | Examples | Log instead |
| --- | --- | --- |
| Secrets | Passwords, tokens, cookies, keys, one-time codes, connection strings | Whether it was present |
| Addresses with secrets | Links for reset and invitation, signed links | The route pattern |
| Personal data | Name, email, phone, birth date, exact location | The user id |
| Content | Texts, messages, files, prompts and answers of a model | Length, count, type |
| Payment | Card number, security code, IBAN | The id at the payment provider |
| Bodies and headers | As a whole, also on an error | The names of the fields that failed validation |

The IP address is personal data in many countries. Keep it where a limit or
the record of sign-ins needs it, and leave it out of the event of every
request. What the law asks of a product is a question for its owner, not for
the logger.

## Why not a list of paths

Loggers offer redaction by path: `["password", "*.password"]`. It fails in
three ways, and all three were seen:

1. One level deeper than the paths, the value was printed.
2. Another spelling (`user_password`, `X-Api-Key`) is another path.
3. The text of a message and of a stack has no path.

A list is only as complete as the memory of its author. A property is tested
with generated input.

## What the redaction does

1. **By name, at any depth.** The key is compared without case, `-`, `_` and
   `.`, and the name may stand inside it: `newPassword`, `set-cookie`. Short
   words (`pin`, `otp`, `auth`) must be the whole key; otherwise `shipping`
   and `author` would vanish.
2. **By shape, inside every text.** Bearer and basic credentials, JWTs,
   private keys, the password in `scheme://user:password@host` (also with a
   raw `@` or `/` in it), secret query parameters, common key prefixes, email
   addresses. The name of the event goes through the same filter.
3. **Class instances become their name.** `[Request]`, `[Client]`. A URL and
   a date print as text.
4. **`null` and `undefined` stay visible** under a secret name. "The key was
   missing" is often the answer.
5. **Limits:** depth 8, 50 items, 8,192 characters. Text is cut before the
   last space, so no half of a secret stays without the part that gives it
   away.
6. **The error of a failed query loses its message.** Drizzle puts every
   parameter into it, and a parameter has no name and no shape. The error
   is known by its fields `query` and `params`, at any place in a chain of
   causes, and by its text when somebody copied the message into another
   one. What stays: type, code, constraint, the frames of the stack. The
   same holds for what the driver threw below it.
7. **It never throws.** A cycle, a BigInt, a getter and a proxy that throw
   become something printable. An exception in the logger would turn a handled
   error into an unhandled one.

## The laws

| Law | Seeded fault it caught |
| --- | --- |
| A value under a secret name never appears, at any depth, in any spelling, also inside an error and its causes | Redaction of one spelling |
| A secret with a known shape never appears, wherever it stands, also when the text is cut | Cutting in the middle of the secret |
| A parameter of a failed query never appears, however often the error was wrapped | A failed query printed like any other error |
| Data without secrets comes out unchanged | An output that says nothing |
| Any value becomes one line of JSON | `JSON.stringify` alone |

The fourth law matters as much as the first. Without it the safest logger is
one that prints `{}`.

## Adding a name or a shape

1. Add the name to `SECRET_KEY_PARTS`, or to `SECRET_KEYS` when it is short.
2. Add it to `SECRET_NAMES` in the test, and see the test fail without the
   change.
3. When a harmless key disappears, add it to `SAFE_KEYS`. `inputTokens` is
   there: it is a number somebody pays for.
4. A new pattern must be linear: bounded repetition, no two neighbours that
   match the same characters. The test for hostile text shows a slow one.
   This code runs on input of strangers.
5. Add the name to `secretNames`, or a short one to `secretWholeNames`, in a
   copy of `scan-rules.json` and pass it with `--rules`, so that both scripts
   know it.

## The other ways out

| Way | Rule |
| --- | --- |
| Spans | No text of a query, no address, no message of an error. Only names, codes and patterns ([tracing.md](tracing.md)) |
| Metrics | Attributes from a closed set hold no person ([metrics.md](metrics.md)) |
| Error tracker | `toLogValue()` before it is handed over ([errors.md](errors.md)) |
| Browser | The reporter removes the query and the fragment before it sends ([browser.md](browser.md)) |
| The library of the database | Its error holds the parameters of the query. The adapter throws a safe one instead (the topic `database`, security.md). The redaction catches the error of an ORM that got through; a raw error of a driver without it is printed with its message, so the adapter is the wall there |
| Access log of the proxy | It has every address with its query. So no secret belongs in a query |
| Text a person types into a ticket | Outside the code. Say it in the form |

## How long it is kept

1. Set a time at the store: 14 to 30 days answers nearly every question
   about a request. "For ever" is a decision that nobody made.
2. When a user deletes the account, the lines still hold the id. Without the
   table that id names nobody, and the lines end by their time.
3. An audit record ("who changed this right") is not a log line. It is data
   of the product, in the database, with its own time and access.

## After a leak

1. Change the secret first. Deleting the line does not bring it back: it was
   copied to the store, its index and its backups.
2. Delete the lines at the store, and ask how long backups live.
3. Add the name or the shape with a failing test.
4. Run `log-lines-check.ts` over a sample of current output.

## Errors and fixes

| Symptom | Cause | Fix |
| --- | --- | --- |
| A useful field is `[redacted]` | Its name holds a secret word | Rename it, or add it to `SAFE_KEYS` |
| `[Request]`, `[Object]`-like values in a line | An instance was passed | Name the fields |
| `[circular]`, `[too deep]` | A whole model was passed | Pass ids |
| An email address in a line | A user typed it into a field that is logged | Do not log content |
| A secret in the output, although redaction works | It was printed by `console`, not by the logger | `log-scan.ts` |
