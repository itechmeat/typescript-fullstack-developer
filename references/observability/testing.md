# Testing what the system says

Read this when writing tests for events, redaction, crashes or telemetry.
Which kind of evidence comes first belongs to the topic `methodology`. All
examples run under `bun test` on Bun 1.5.0.

## Contents

- What deserves a test
- Reading events in a test
- Every outcome, one event
- Laws
- The process as a whole
- Telemetry with a real collector
- The browser
- Checking the output of a run
- What not to test
- Errors and fixes

## What deserves a test

An event is an output of the system, like a response. Alarms and queries
depend on its name and its fields. A renamed field breaks them in silence.

1. Each outcome of a request leaves one event with the right outcome.
2. A failure is logged once and reported once, with code and cause.
3. No secret passes.
4. A crash leaves a line.
5. A job that fails leaves a line.

## Reading events in a test

```ts
const { log, lines } = memoryLog();
const app = createObservedApp({ ...deps, log });
await app.request("/api/notes/broken/translation");
expect(lines).toHaveLength(1);
expect(lines[0]).toMatchObject({
  level: "error",
  fields: { errorCode: "database-unavailable", err: { causes: [{ message: "disk" }] } },
});
```

1. **Count the lines first.** `toMatchObject` on the first line is green when
   there are three.
2. **`toMatchObject`, not `toEqual`.** A new fact must not break twenty tests.
3. **Name the fields that alarms use,** and no others.
4. **`memoryLog()` redacts like the real logger.** A test that sees a secret
   there has found one.
5. **Never replace `console`.** On Bun, a replaced `process.stdout.write` did
   not see `console` output either. A log that is passed in needs no trick.

## Every outcome, one event

A table with one row per way to answer: a success, a refusal, a defect, an
unknown path, a wrong method. `request-event.test.ts` has it. Add a row when
a middleware begins to answer by itself; it is the one that is registered in
the wrong place.

A client that leaves needs a real server: `app.request()` has no connection
that could close. The test starts `Bun.serve` on port 0 and aborts a `fetch`.

## Laws

A statement with "never" or "whatever" is a law over generated input:

| Statement | File |
| --- | --- |
| A planted secret never appears | `redact.test.ts` |
| Any value is one line of JSON | `redact.test.ts` |
| No caller can forge or break a line | `logger.test.ts` |
| The API accepts whatever the browser reports | `browser-reporter.test.ts` |

Each law was seen red on a seeded fault. A law does not replace the named
cases: a plain example found that the serializer of the logger had rewritten
the type of every error.

## The process as a whole

`main.test.ts` starts the real program with `Bun.spawn`, reads its standard
output and sends SIGTERM. Only this proves that:

1. Standard output holds nothing but JSON lines.
2. The settings reach the logger.
3. The stop lets an open request end, also after a second signal, writes its
   line and ends with 0.
4. A crash, of both kinds, ends with 1 and one `fatal` line, and the spans are
   sent.

It takes well under a second. Without it, all parts are tested and nobody has
seen them together.

## Telemetry with a real collector

The same test runs a small server that takes `/v1/traces` and `/v1/metrics`,
and gives its address to the program. It checks what a backend would see: one
trace, the right parents, the header on the outgoing call, no query string.

A mocked exporter proves only that the mock was called. The defects of
telemetry are in between: a start in the wrong order, a missing shutdown, a
name that nobody expected.

## The browser

1. **Rules without a browser** (limits, deduplication, what is left out) run
   in Node under Vitest.
2. **Listening runs in Chromium.** The errors are thrown inside a frame: on
   the own window the test runner takes them for its own and fails the run.
3. **Vitals need a page that painted something and then hides.** The test
   first waits for the paint with an observer of its own, then sets
   `visibilityState` and sends the event. Without the wait it passed alone
   and failed in 4 of 8 runs side by side.

## Checking the output of a run

After a manual or an end-to-end run:

```bash
bun run start > app.log &
# good, refused and failing requests
bun scripts/observability/log-lines-check.ts app.log
```

It finds what no unit test looks for: a library that prints text, a secret
under a name nobody thought of, a second event for one request. In a pipeline
it runs on the log of the end-to-end tests.

## What not to test

1. The exact text of a message. Test the code.
2. That `log.info` was called. Test the event.
3. The time and the duration, beyond their presence.
4. Pino, the SDK and the browser. The laws test our use of them.
5. `debug` lines.

## Errors and fixes

| Symptom | Cause | Fix |
| --- | --- | --- |
| A test passes, production has no line | The test logs into its own logger | Pass `log` through the app |
| The event is missing in a test | It is read before the response is awaited | Await the response first |
| Noise in the test output | The app prints with `console` | `log-scan.ts` |
| Vitest reports an unhandled error | Thrown on the window of the runner | Throw it in a frame |
| "The output never holds the value" fails once in many runs | The value, such as `abc`, also occurs in a random hexadecimal id | A marker with letters after `f`, such as `s3cr3t` |
| A crash test hangs | The program has no end after the handler | The handler ends the process |
