# Observability

Read this first when a task touches a log, an error report, a trace, a
metric, a health route, or the question "what happened in production". It has
the defaults, the rules that always hold, the order of the work and the list
of the other files.

Checked on 2026-12-21 against Pino 10.4.0, OpenTelemetry for JavaScript
(API 1.10.0, SDK 3.2.0, OTLP exporters 0.303.0), web-vitals 6.2.3,
Hono 5.0.5, Zod 4.6.7, Vite 8.4.5, Vitest 5.1.2, Bun 1.5.0 and TypeScript
7.1.2. "Checked" in this topic means run against these versions. What was
only read in documentation says so.

## Contents

- Which file to read
- Rules that always hold
- Defaults
- Mistakes agents make
- Tools of this topic
- Limits

## Which file to read

| Task | File |
| --- | --- |
| The logger, levels, names of events, fields, output on Bun | [logging.md](logging.md) |
| What the event of a request holds, order of the middleware, ids | [request-event.md](request-event.md) |
| Where to log an error, crashes, the port to an error tracker | [errors.md](errors.md) |
| Secrets, personal data, the redaction and its laws | [redaction-and-privacy.md](redaction-and-privacy.md) |
| OpenTelemetry on Bun, spans, trace context across the network | [tracing.md](tracing.md) |
| The first metrics, attributes, alarms | [metrics.md](metrics.md) |
| `/health`, `/ready`, start and stop | [health.md](health.md) |
| Timers, queues, commands | [background-work.md](background-work.md) |
| Errors and web vitals from the browser, source maps | [browser.md](browser.md) |
| Cost, sampling, what a small team should not build yet | [volume-and-scope.md](volume-and-scope.md) |
| Finding a cause from the log | [debugging.md](debugging.md) |
| Tests that a failure leaves its event | [testing.md](testing.md) |
| A whole feature or review, step by step; the meaning of a word | [workflow.md](workflow.md) |

## Rules that always hold

1. **One unit of work, one event.** The event has the outcome, the duration,
   the route pattern, the ids and the error code. Ten lines per request
   must be joined before they say anything, and under load they mix.
2. **The name of an event is a constant.** What varies is a field. A
   sentence with values in it cannot be counted.
3. **The logger is passed in, never imported.** A line of an imported logger
   has no request id, and no test can read it.
4. **A library prints nothing.** It returns or throws. The program that uses
   it decides what is worth a line.
5. **An error is logged once, where the work ends.** Code in the middle adds
   a cause and throws on. Logged at three levels, one failure looks like
   three.
6. **No secret and no personal data in any signal.** Not in a log, not in an
   attribute of a span, not in a metric, not in a report from the browser.
   Redaction is the second wall and is tested as a law.
7. **The route pattern, never the address.** `/reset/:token` is safe and can
   be grouped. `/reset/8f3a` is neither.
8. **Metric attributes come from a closed set.** Every new value is a new
   series. An id in an attribute ends in a full collector.
9. **Telemetry never breaks the work.** A tracker that is down, a collector
   that hangs, a value that cannot be printed: the request goes on.
10. **A failure path has a test that reads its event.** Otherwise the line
    is missing on the one day somebody needs it.

## Defaults

| Decision | Default | Instead only when |
| --- | --- | --- |
| Unit of the log | One wide event per request, per job run, per crash | A stream: one more event at its end; a long job: progress once a minute |
| Logger | Pino behind the small `Log` port of `logger.ts` | Never `console` in the code of the application |
| Output | JSON lines on standard output, written synchronously | Never a file, a network call or a worker thread of the logger |
| Collection | The platform reads standard output | Never the application |
| Redaction | One recursive function for every line, with laws | Never a list of paths |
| Errors | In full on the event of the work that failed; the same value to the `ErrorReporter` port | A vendor for error tracking: one more adapter of the port |
| Traces and metrics | Off until an endpoint is set; then OpenTelemetry over OTLP/HTTP, started by hand | One process and a good event answer the questions: leave it off |
| Instrumentation | Small functions around the request, the query and `fetch` | Never packages that patch modules |
| Browser | Own small reporter to a route of the own API | A vendor needs its own SDK: behind the same three functions |
| Source maps | `hidden`, kept with the release, never deployed | Never public |

## Mistakes agents make

1. `console.log` "for now" to find a bug, left in the commit. Read the event
   first; add a fact if one is missing. See [debugging.md](debugging.md).
2. `log.info("starting ...")`, `log.info("done")` around every step.
3. `catch (error) { log.error(...); throw error; }` at every level.
4. `log.error("...", { error: error.message })`. The code, the stack and the
   cause are gone.
5. Logging `c.req.raw`, all headers or the body "to have everything".
6. Trusting a list of paths for redaction. `password` two levels deeper was
   printed (checked).
7. Using `routePath(c)` in a middleware for the route. It returned `/*` for
   every request (checked).
8. `error` for a wrong password or a missing page. When everything is an
   error, the alarm is switched off.
9. Setting up an SDK with every instrumentation and a dashboard before there
   is one event worth reading.
10. An error handler in the browser that sends on every error without a
    limit. A render loop then attacks the own API.

## Tools of this topic

The files under `templates/observability/server/` go into the API package.
They import `error-body.ts` and `errors.ts` of the topic `hono` in `src/`. In
the workspace of the topic `architecture` they go into `src/platform/`:
[merging-topics.md](../architecture/merging-topics.md).

| Template | What it is |
| --- | --- |
| `templates/observability/server/package-scripts.json` | A script to read the lines in a terminal, and exact versions |
| `templates/observability/server/oxlintrc.observability.json` | `no-console` as an error, with the exception for scripts |
| `templates/observability/server/src/redact.ts` and `templates/observability/server/src/redact.test.ts` | Any value as plain data without secrets, and its laws |
| `templates/observability/server/src/logger.ts` and `templates/observability/server/src/logger.test.ts` | The `Log` port, Pino behind it, a log for tests |
| `templates/observability/server/src/request-event.ts` and `templates/observability/server/src/request-event.test.ts` | The middleware that writes the event of a request |
| `templates/observability/server/src/error-reporter.ts` | The port to an error tracker, with a console adapter |
| `templates/observability/server/src/process-errors.ts` | The last line of a process that crashes |
| `templates/observability/server/src/background.ts` and `templates/observability/server/src/background.test.ts` | `runJob`: one event per run of a job |
| `templates/observability/server/src/health.ts` and `templates/observability/server/src/health.test.ts` | `/health` and `/ready` |
| `templates/observability/server/src/telemetry.ts` | OpenTelemetry started by hand, off without an endpoint |
| `templates/observability/server/src/tracing.ts` | Spans for the request, a query and `fetch`; the duration metric |
| `templates/observability/server/src/observability-config.ts` and `templates/observability/server/src/observability-config.test.ts` | The settings, as fields for the schema of the environment |
| `templates/observability/server/src/client-report.ts` | The contract between the browser and the API |
| `templates/observability/server/src/client-report-routes.ts` and `templates/observability/server/src/client-report-routes.test.ts` | The route that takes reports from the browser |
| `templates/observability/server/src/observed-app.ts` | The order of all of it in one app |
| `templates/observability/server/src/main.ts` and `templates/observability/server/src/main.test.ts` | Start and stop, tested as a real process with a real collector |

The files under `templates/observability/web/` go into a front end with the
configuration of the topics `vite` and `vitest`. `client-report.ts` is the
file of the server, copied next to them.

| Template | What it is |
| --- | --- |
| `templates/observability/web/package-scripts.json` | Exact versions for the front end |
| `templates/observability/web/src/browser-reporter.ts` | Errors, rejections and web vitals, sent to the API |
| `templates/observability/web/src/browser-reporter.test.ts` | The law that the API accepts every report, and the limits |
| `templates/observability/web/src/browser-reporter.browser.test.tsx` | The same reporter in a real browser |

| Script | What it does | Exit codes |
| --- | --- | --- |
| `scripts/observability/log-scan.ts` | Reads the sources: console calls, errors that disappear or are logged twice, whole requests and secrets in log calls, metric attributes without a limit; tests are left out and counted; the rules are in `assets/observability/scan-rules.json` | 0 none, 1 errors, 2 input |
| `scripts/observability/log-lines-check.ts` | Reads the output of a running program: JSON on every line, required fields, no secret, no second event for a request, a code on every failure; it prints the number of request events | 0 good, 1 findings, 2 input |
| `scripts/observability/symbolicate.ts` | Turns a stack of minified code into positions in the source, with the maps of the release | 0 all frames, 1 some without a map, 2 input |

## Limits

1. `log-scan.ts` reads text. A secret in a variable called `value` is not
   seen. The law of the redaction and `log-lines-check.ts` are the other
   two nets.
2. A secret without a name and without a shape, such as a password in the
   middle of a sentence, passes every filter. Do not build such sentences.
3. The choice of a log store, a tracing backend and an error tracker, their
   dashboards and their price are outside this topic. The templates send
   standard formats, so the choice can change.
