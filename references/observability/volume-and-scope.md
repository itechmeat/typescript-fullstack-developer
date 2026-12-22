# Volume, cost and what to leave out

Read this when the log grows too large, when somebody proposes sampling, or
when choosing what to build first. The size of a line was measured with the
templates.

## Contents

- How much it is
- Make it smaller before sampling
- Sampling events
- The order of building
- What a small team should not build yet
- Choosing a store
- Errors and fixes

## How much it is

One request event of the templates has about 350 bytes. A failure with a
stack and a cause has a few kilobytes.

| Requests | Per day | In 30 days |
| --- | --- | --- |
| 1 per second | 30 MB | 0.9 GB |
| 10 per second | 300 MB | 9 GB |
| 100 per second | 3 GB | 90 GB |

Most systems of a small team are in the first line. There, sampling saves
nothing and costs the one line somebody needs.

Compute the same for a proposal: lines per request, times bytes, times
requests, times days. Ten lines per request is ten times the table.

## Make it smaller before sampling

1. **One event instead of steps.** This is the largest factor.
2. **Quiet routes** for checks and other things that ask every few seconds.
3. **`debug` off.** Not filtered at the store: not written.
4. **No content.** Lengths and counts instead of texts.
5. **A shorter time at the store.** Failures 30 days, the rest 7, when the
   store can do that.
6. **Limits on what strangers can cause.** The route for browser reports has
   them. A 404 per scan of a bot is one short line.

## Sampling events

When the table says that it is still too much:

1. **Keep every event that is not `ok`,** and every slow one.
2. **Keep one of n of the rest, decided by the request id,** not by chance in
   each place. All lines of one request then share one fate.
3. **Write the rate on the line:** `sampleRate: 10`. Whoever counts multiplies.
   Without it all numbers are silently wrong.
4. **Take the counts from a metric** from then on ([metrics.md](metrics.md)).

Never sample `error`, `fatal`, jobs, or records of who did what.

Traces are sampled apart from events and earlier
([tracing.md](tracing.md)).

## The order of building

Each step answers questions that the one before cannot. Stop when no question
is open.

| Step | Work | Answers |
| --- | --- | --- |
| 1 | Request event, crash handlers, redaction | What happened to this request? |
| 2 | A check from outside, an alarm on failures and on missing jobs | Is it broken now? |
| 3 | Browser reports with the release, maps kept | Does it work for visitors? |
| 4 | An error tracker behind the port | Is this failure new? Who takes it? |
| 5 | The duration metric, one or two of saturation | Is it getting worse? |
| 6 | Traces | Where in several services is the time? |

Steps 1 and 2 belong into the first release. Step 3 belongs there when the
front end is more than a page of text.

## What a small team should not build yet

1. **An own stack for logs, metrics and traces.** Four services to run, to
   update and to back up, to watch one. Use what the platform has.
2. **A dashboard before a question.** Nobody looks at it after the second
   week. Save the three queries that were useful in the last incident.
3. **Spans around functions.** A profiler answers that, for free.
4. **Targets and error budgets** with one product and no contract. An alarm
   on the part of failures is the same idea in one line.
5. **A layer over OpenTelemetry** that hides it. It is the layer.
6. **Own aggregation in the database.** A table of events next to the orders
   grows faster than the orders.
7. **Session recordings and heat maps.** Another purpose, other duties.
8. **An agent that repairs production by itself.** First the event must be so
   good that a person finds the cause in a minute.

## Choosing a store

Not a part of this topic, but four questions decide it. Can it search JSON
fields without a setup per field? Can it alarm on absence? Does it take
OTLP, so that a change is an address and not a rewrite? What does it cost at
ten times the volume?

The application does not change with the answer: lines on standard output,
OTLP for the rest, one adapter for errors. That is what the ports are for.

Start with the tools of the shell when there is no store. JSON lines in a
file are searched well by `jq` ([debugging.md](debugging.md)).

## Errors and fixes

| Symptom | Cause | Fix |
| --- | --- | --- |
| The bill doubled after a release | A line in a loop, or a new `info` per item | Group by `event`, look at the first |
| Counts and metrics differ | Sampling without `sampleRate` | Write the rate |
| Half of the lines of one request are missing | Sampling by chance per line | Decide by the request id |
| The store refuses lines | A line above its limit, usually a stack or content | The limits in `redact.ts` |
