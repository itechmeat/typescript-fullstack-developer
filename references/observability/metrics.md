# Metrics

Read this when adding a counter or a histogram, choosing an attribute, or
setting an alarm. Checked with `@opentelemetry/sdk-metrics` 3.2.0 on
Bun 1.5.0.

## Contents

- Events first
- The four that come first
- The duration of requests
- The cardinality trap
- Saturation on Bun
- Counting what the product does
- Percentiles
- Names and units
- Errors and fixes

## Events first

With one wide event per request the store of the logs can already count:
requests per route, the part that failed, the slowest percent. That is a
metric without a second system.

Add real metrics when one of these is true:

1. The volume makes counting lines slow or expensive.
2. Events are sampled, so counting them is wrong.
3. An alarm must work within a minute.
4. The value belongs to no request: a queue, a pool, memory.

## The four that come first

| Signal | Question | Where from |
| --- | --- | --- |
| Rate | How much is asked of us? | The count of `http.server.request.duration` |
| Errors | Which part fails? | The same, with the status or `error.type` |
| Duration | How long do people wait? | The same histogram |
| Saturation | How full is it? | Below |

**One histogram gives three of the four.** `traceRequests()` records it. A
counter for requests next to it is a second truth.

Look at the duration of failures and of successes apart. A route that fails
at once makes the average better.

## The duration of requests

`http.server.request.duration` in seconds, with the bucket bounds that the
conventions name (5 ms to 10 s). The template passes them as `advice`; the
defaults of the SDK are made for milliseconds and would put nearly every
request into the first bucket.

Attributes: method, route pattern, status, scheme and `error.type`. A method
that no standard knows is written as `_OTHER`, because a client can invent
methods without end.

## The cardinality trap

Each combination of attribute values is a series of its own, with its own
memory in the process and its own price at the store. Six methods, forty
routes and ten statuses are at most 2,400. A user id is one per user, times
all the others.

1. **Only values from a closed set:** route pattern, status, error code, name
   of a job, plan.
2. **Never:** any id, path, address, email, message of an error, user agent,
   time.
3. **The SDK hides the damage, or passes it on.** Past 2,000 series of one
   instrument between two exports it puts the rest into one series with the attribute
   `otel.metric.overflow`: 5,000 users at once gave 2,000 series, and the
   last held 3,001 of them. The total is right and every split is wrong. The
   limit begins anew with each export: the same 5,000 users over five
   exports all arrived, without a sign, and the store pays for each
   (`@opentelemetry/sdk-metrics` 3.2.0, both temporalities). So the missing
   attribute is no proof that the labels are closed.
4. **The id belongs on the event.** The metric says that something is wrong,
   the event says for whom.

`log-scan.ts` reports an attribute with such a name.

## Saturation on Bun

What runs full first is different in each system. Pick the one or two that
have a hard end:

| Resource | How to see it |
| --- | --- |
| The event loop | `monitorEventLoopDelay()` from `node:perf_hooks`. It showed 130 ms after 120 ms of blocking work (checked) |
| Memory | `process.memoryUsage().rss` against the limit of the container |
| A pool of connections | Its own numbers: in use, waiting |
| A queue | The age of the oldest item, not its length |
| The disk with the database file | The platform |

`eventLoopUtilization()` always gives zeros on Bun (read), so do not build an
alarm on it.

Record such a value with an observable gauge, or as one event a minute when
there is no metric store:

```ts
const delay = monitorEventLoopDelay({ resolution: 20 });
delay.enable();
metrics
  .getMeter("app")
  .createObservableGauge("app.event_loop.delay.max", { unit: "s" })
  .addCallback((result) => {
    result.observe(delay.max / 1e9);
    delay.reset();
  });
```

## Counting what the product does

One or two numbers of the product find defects that no technical number
shows: orders per hour, sign-ins, files converted. When they fall to zero and
everything is green, something is broken. Take them from the events. A
counter is worth it only with an alarm on it.

## Percentiles

1. Read the 95th or 99th percentile, not the average. The average is what
   nobody waits for.
2. Percentiles cannot be added or averaged over processes. Buckets can. This
   is why the metric is a histogram and not a finished number.
3. With ten requests an hour a percentile is one request. Look at the events.

## Names and units

1. A convention exists: take its name and unit. HTTP, databases, runtimes and
   messaging have one.
2. Own metrics start with the name of the application: `app.mail.sent`.
3. Seconds and bytes as units, given in `unit`, not in the name.
4. A counter only grows. What goes up and down is a gauge or an up-down
   counter.

## Errors and fixes

| Symptom | Cause | Fix |
| --- | --- | --- |
| A metric never arrives | Created before `startTelemetry()` | Create it inside a function that runs later |
| `otel.metric.overflow` appears | An attribute without a closed set | Remove the attribute |
| All durations are in the first bucket | Bounds for milliseconds, values in seconds | `advice` with the bounds in seconds |
| A command that runs 5 s exports nothing | The reader exports once a minute | `await telemetry.shutdown()` at the end |
| Numbers do not match the log | The log is sampled | Count with the metric |
