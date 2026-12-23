# The logger

Read this when setting up the logger, choosing a level, naming an event or a
field, or replacing `console`. Checked on Bun 1.5.0 with Pino 10.4.0.

## Contents

- The port
- Why Pino
- What Bun changes
- Events and fields
- Levels
- Where the logger comes from
- Reading lines in a terminal
- Errors and fixes

## The port

The code of the application sees `Log` from
`templates/observability/server/src/logger.ts`, not Pino:

```ts
log.info("note.created", { noteId });
log.warn("mail.retried", { attempt: 2 }, error);
log.error("job.run", { job, outcome: "failed" }, error);
const forTenant = log.child({ tenantId });
```

1. **The type refuses the common leaks.** A `Request`, a class instance or a
   function as a field does not compile.
2. **The thrown value is the last argument.** `catch (error)` gives
   `unknown`; no cast is needed and no field name can be wrong.
3. **Every line goes through the redaction.** There is no second way out.
4. **A bound field wins.** A caller cannot replace the `requestId` of its
   own line.
5. **`memoryLog()` for tests.** The test reads events, not text.

A port also keeps a library free of a logging dependency: it takes a function
or returns a value.

## Why Pino

Six candidates printed 200,000 lines with one nested object on Bun 1.5
(one machine, the order matters more than the numbers):

| Candidate | Time | What decided |
| --- | --- | --- |
| Pino 10.4, default | 253 ms | Fast, synchronous, 13 packages |
| Pino with `redact` paths | 482 ms | Missed a `password` one level deeper than the paths |
| Winston 3.19 | 466 ms | Printed an error as `{ code }` without its message |
| tslog 5.5 | 575 ms | A getter that throws lost the line |
| LogTape 2.4 with redaction | 690 ms | Redacts at any depth, but lost a line in silence when a getter threw |
| `process.stdout.write` with `JSON.stringify` | 183 ms | Throws on a cycle and on a BigInt |

So Pino writes the line, and the redaction is our own.

**Do not use the option `redact` of Pino.** It takes paths. With
`["password", "*.password"]` a password two levels deeper was printed
(checked).

**Do not give a plain object to Pino under the key `err`.** Its serializer
for `err` rewrote our `type` to `"Object"` (checked). The template switches
that serializer off, because the error is plain data already.

## What Bun changes

| How the lines leave | Normal end, `process.exit`, a throw | SIGTERM without a handler |
| --- | --- | --- |
| Default, synchronous | All 1000 lines arrived | All 1000 |
| `sync: false` | All 1000 | 1 of 1000 |
| A transport (`pino/file`) | All 1000 | 0 of 1000 |

1. **Stay synchronous.** The lines before a crash are the ones that matter.
2. **No transport.** It runs in a worker thread. It also failed to start in
   a program made by `bun build --compile` and by `bun compile`, while the
   default worked in both (checked).
3. Replacing `process.stdout.write` does not capture `console.log` on Bun.
   A test that listens there sees nothing. Pass a `destination` or use
   `memoryLog()`.

## Events and fields

1. **Name an event `thing.what_happened`:** `note.created`, `job.run`,
   `http.request`, `ready.check_failed`. A constant in the code, so a search
   finds the line of code and the lines of the log.
2. **camelCase for fields, with the unit in the name:** `durationMs`,
   `sizeBytes`. A number without a unit is read wrong once.
3. **Three names are not ours:** `trace_id`, `span_id` and `trace_flags` are
   written as OpenTelemetry spells them for JSON logs (read), so a backend
   joins the line to the trace.
4. **Every line carries** `level`, `time` (ISO 8601), `event`, `service`,
   `release` and `environment`. Without the release nobody can say whether a
   failure is new.
5. **An id, not the object.** `userId` finds the user; the user does not
   belong in the log.
6. **One type per field in all events.** `status` as a number here and as a
   word there splits the field or drops lines in many stores.
7. **A reserved name moves aside.** A field called `level` becomes
   `field_level`; it cannot forge the line.

## Levels

| Level | Meaning | Who acts |
| --- | --- | --- |
| `fatal` | The process ends after this line | Now: the platform restarts it, a person looks |
| `error` | Somebody did not get what they asked for, and it is our fault | Today |
| `warn` | It worked, but not as planned: a retry, a fallback, a failed check | When the number rises |
| `info` | Normal, and worth counting: a request, a job, a start | Nobody |
| `debug` | For a search that is going on now | Off in production |

1. A refusal (401, 403, 404, 409, 422) is `info`. The system did its work.
2. An error of a visitor's browser is `warn`. One report proves no defect.
3. `warn` without a number to watch is noise. Then it is `info`, or nothing.
4. The level is a setting (`LOG_LEVEL`), read at the start. A changed level
   needs a restart; that is enough here.

## Where the logger comes from

1. `main.ts` creates it and hands it to `createApp`, to jobs and to the
   crash handlers.
2. Inside a request use `c.var.log`: it has the request id. Hand it down as
   an argument to a service that needs it.
3. Most services need no logger. They return a value or throw, and the event
   of the request says the rest. Add a fact with `c.var.facts.add()`.
4. A function that takes a `Log` only for `log.debug` should not take it.
5. Command line tools print text for a person. `console` is right there. The
   two entry points of the topic `database`, `src/db/migrate.ts` and
   `src/db/seed.ts`, are declared in both places that look for `console`: the
   override in `oxlintrc.observability.json` and `commandLinePrograms` in
   `assets/observability/scan-rules.json`. For a tool of the project add it to
   the override and pass `--ignore` to `log-scan.ts`.

`hono/logger` is not a replacement: it writes two lines of coloured text per
request and prints the address with its query string (checked).

## Reading lines in a terminal

The program writes JSON everywhere, also on the machine of a developer. The
reader formats it:

```bash
bun --watch src/main.ts | bunx --no-install pino-pretty --messageKey event
```

A second format inside the program is a branch that is never tested, and it
is active on the day the setting is wrong.

## Errors and fixes

| Symptom | Cause | Fix |
| --- | --- | --- |
| The last lines before a stop are missing | A transport or `sync: false` | The synchronous default |
| `Cannot find package 'real-require'` in a compiled program | A transport in `bun build --compile` | No transport |
| `err.type` is `"Object"` | The serializer of Pino saw a plain object | `serializers: { err: (error) => error }` |
| An error field is `{}` or has no message | An `Error` under another key than `err` in plain Pino | The last argument of the port |
| Lines without a request id | An imported logger | `c.var.log` |
| The platform shows one error as twenty lines | Text with line breaks on standard output | Find the `console` call, or the crash without handlers ([errors.md](errors.md)) |
