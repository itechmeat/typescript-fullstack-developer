# Tracing with OpenTelemetry on Bun

Read this when a request passes more than one process, when the event says
"slow" and not where, or when OpenTelemetry behaves differently on Bun than
its documentation says. Checked on Bun 1.5.0 with the API 1.10.0, the SDK
3.2.0 and the OTLP exporters 0.303.0, against a local collector.

## Contents

- When it is worth it
- The setup
- What works on Bun, and what does not
- Why no instrumentation packages
- The spans
- The context through async code
- The context across the network
- Sampling
- Stopping
- Errors and fixes

## When it is worth it

The event of a request already has `dbMs`, `dbCount`, `httpMs` and
`httpCount`. For one process that answers most questions. Turn tracing on
when one request passes several own services, or when calls run in parallel
and their order matters.

The nine packages of the templates installed 14 packages and 22 MB. The
all-in-one package `@opentelemetry/sdk-node` installed 68 and 42 MB, and it
is marked experimental.

## The setup

`telemetry.ts` starts the SDK by hand; `tracing.ts` uses the API package only.

1. **No endpoint, no telemetry.** Without `OTEL_EXPORTER_OTLP_ENDPOINT`
   nothing starts and every function of `tracing.ts` does nothing. Tests and
   local runs need no collector.
2. **Start it before the app is created.** A counter made before
   `startTelemetry()` stayed silent for ever. A tracer fetched before it
   worked, because it looks up the provider later (both checked).
3. **SDK 3 has new names.** The class is `TracerProvider` from
   `@opentelemetry/sdk-trace`. Examples with `NodeTracerProvider`,
   `sdk-trace-base` or `sdk-trace-node` are for the 2.x line. `spanProcessors`
   and `readers` are options of the constructor, and `BatchSpanProcessor`
   takes `{ exporter }`.
4. **The key for the backend** goes into `OTEL_EXPORTER_OTLP_HEADERS`
   (`name=value`). The exporters read it themselves (checked). It is a
   secret: it never goes into the code.
5. **Logs stay on standard output.** They join the trace by `trace_id`. A
   second way for logs is a second thing that fails.

## What works on Bun, and what does not

| Part | On Bun 1.5 |
| --- | --- |
| Spans and metrics over OTLP/HTTP | Works |
| `AsyncLocalStorageContextManager`, nested spans | Works |
| The same in a bundle, `bun build --compile`, `bun compile` | Works |
| `@opentelemetry/instrumentation-undici` for `fetch` | Works, and exported the full address with its query |
| Channel `http.server.request.start` for `Bun.serve` | Never fired |
| Channel `sqlite.db.query` for `bun:sqlite` | Never fired |
| Packages that patch modules at load time, under `bun compile` | Instrument nothing (read in the documentation of Bun) |

## Why no instrumentation packages

1. **They see little of this stack.** `Bun.serve` and `bun:sqlite` tell them
   nothing.
2. **They export too much.** The one for `fetch` wrote `url.full` and
   `url.query` with a token in it, and marked every 404 as an error.
3. **They can be silent.** After a change of the build they instrument
   nothing, and an empty trace looks like a quiet day.

Three functions replace them, and their call is visible in the code:
`traceRequests()`, `tracedQuery()`, `tracedFetch()`.

## The spans

| Span | Name | Attributes |
| --- | --- | --- |
| Request | `GET /api/notes/:id` | method, route, status, `error.type` |
| Query | `SELECT notes` | `db.system.name`, `db.operation.name`, `db.collection.name` |
| Outgoing call | `POST` | method, `server.address`, status, `error.type` |

1. **The names come from the semantic conventions,** as constants of
   `@opentelemetry/semantic-conventions`. Own names make every ready
   dashboard useless.
2. **The name of a span has no value in it.** Without a route it is only the
   method. The conventions forbid the path there.
3. **An error is a code.** `error.type` and the status `ERROR`. The message
   and the stack are in the log line. The conventions also move away from
   exceptions as events of a span, in favour of logs (read).
4. **4xx is an error for the client span and not for the server span.** The
   server did its work.
5. **Do not make a span for a function.** A span is worth it where time is
   spent waiting: network, database, queue, model.

```ts
export const findNote = (id: string) =>
  tracedQuery({ system: "sqlite", operation: "SELECT", table: "notes" }, async () => ...);
```

Place `tracedQuery` in the repository, so that no route can forget it.

## The context through async code

The active span lives in `AsyncLocalStorage`. Checked on Bun 1.5:

| Where | Is the context there |
| --- | --- |
| After `await`, in `Promise.all`, a timer, a microtask | Yes |
| A listener of an `EventEmitter` | The one of the place that emits |
| A function put into an array and called later (a queue in memory) | No |
| Messages to a `Worker`, `MessagePort`, `BroadcastChannel` | No (read) |

For the last two, send the ids as data.

The context is good for ids and for nothing else. A user, a database or a
transaction from `AsyncLocalStorage` is an argument that no signature shows.

## The context across the network

1. **`traceparent` is the header** (`00-<trace>-<span>-<flags>`).
   `tracedFetch()` writes it with `propagation.inject`. An invalid one is
   ignored and a new trace begins.
2. **Do not trust it from the public.** Anybody can send one, force sampling
   and join two traces. The specification names this as a risk for the bill.
   `traceRequests()` starts a new trace; `{ trustParent: true }` is for a
   service that only your own services can reach.
3. **No `baggage`.** That propagator is not registered. It would send its
   values to every host that is called.
4. The ids are random. They say nothing about a person, so a header to a
   foreign service gives nothing away but the fact that two calls belong
   together.
5. From the browser, no trace is started. It costs a large package for a
   question that the request id answers.

## Sampling

`ParentBasedSampler` with `TraceIdRatioBasedSampler`: the first service
decides, all others follow. With a ratio of 0.1, 93 of 1000 traces were kept.

1. Start with 1. Lower it when the bill or the volume says so.
2. A trace is sampled at its start, when nobody knows that it will fail. The
   event of the request is never sampled with it, so no failure is lost.
3. Metrics count every request, whatever the ratio is.

## Stopping

`shutdown()` sends what is in memory. Without it the last spans and, for a
process that lives less than a minute, all metrics are lost.

It is limited to three seconds. With a collector that refused and with one
that did not answer, the process still ended after three seconds (checked).
Requests are not touched by a collector that is down.

## Errors and fixes

| Symptom | Cause | Fix |
| --- | --- | --- |
| Metrics are missing, spans are there | The instrument was created before the start | `startTelemetry()` first |
| Every span is a root | No context manager, or the work left through a queue | `context.setGlobalContextManager(...enable())`; send ids as data |
| Every request has the route `/*` | A ready middleware with `routePath()` | `traceRequests()` |
| Nothing arrives, no message | The path `/v1/traces` is missing in a `url` option | `telemetry.ts` adds it to the endpoint |
| Works with `bun run`, empty when compiled | A package that patches modules | The three functions |
| `TracerProvider` is not exported | `sdk-trace-base` 2.x is installed | `@opentelemetry/sdk-trace` 3.x |
