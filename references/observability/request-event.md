# The event of a request

Read this when adding the request event to an app, when a handler wants to
log something, or when a line has the wrong route, id or outcome. Checked on
Hono 5.0.5 and Bun 1.5.0.

## Contents

- One event
- What it holds
- Facts instead of lines
- The order of the middleware
- The route pattern
- The outcome
- The request id
- What the event does not see
- Errors and fixes

## One event

```json
{"level":"info","time":"2026-12-21T23:08:22.181Z","noteId":"n1","dbMs":0.1,"dbCount":1,
 "requestId":"e656070f-5204-4371-82e4-e1a8b04f1e19","method":"GET",
 "route":"/api/notes/:id/translation","status":404,"outcome":"refused","durationMs":1.1,
 "errorCode":"not_found","service":"notes-api","release":"1.4.0","environment":"production",
 "event":"http.request"}
```

It is written once, when the response is ready. Most questions are then a
filter on one line: which route is slow, for whom, since which release, with
how many queries.

## What it holds

| Field | Why |
| --- | --- |
| `requestId` | Finds the other lines, and the user can read it to support |
| `method`, `route` | Grouping. The pattern, never the address |
| `status`, `outcome` | Counting failures without a list of numbers |
| `durationMs` | Slow routes |
| `errorCode`, `err` | What failed; `err` in full only for `failed` |
| `dbMs`, `dbCount`, `httpMs`, `httpCount` | Whose time it was. A `dbCount` of 40 is a query in a loop |
| `trace_id` | The spans, when tracing is on |
| Facts of this system | `noteId`, `itemCount`, the plan of the tenant |

Leave out the address, headers, bodies, names, email addresses and the IP
address. See [redaction-and-privacy.md](redaction-and-privacy.md).

## Facts instead of lines

```ts
c.var.facts.add({ noteId, itemCount: items.length });
const note = await c.var.facts.measure("db", () => notes.find(noteId));
```

1. **`RequestFacts` is a type, edited at `SUBJECT`.** A new fact is a change
   that a reviewer sees. An open record becomes a place for everything.
2. **Add facts early.** A handler that throws later still has them on its
   event.
3. **A line of its own only for something that is no part of the request**
   and somebody will count: `mail.retried`, `cache.rebuilt`. It carries the
   request id by itself through `c.var.log`.

## The order of the middleware

| Step | Middleware | Why here |
| --- | --- | --- |
| 1 | `requestId()` | The id exists before anything can fail |
| 2 | `traceRequests()` | The span is active when the event is written, so the line has `trace_id` |
| 3 | `requestEvent()` | Everything below it is seen, refusals too |
| 4 | `methodNotAllowed()`, security headers, CORS, limits, auth, routes | The order of the topic `hono` |

1. **What answers above the event is invisible.** A limit registered first
   refuses thousands of requests, and the log is quiet.
2. **`onError` must not log.** Hono catches a thrown error, calls `onError`
   and keeps the error in `c.error`. After `await next()` the event reads it
   there (checked). `try`/`catch` around `next()` catches nothing.
3. Delete `logUnexpected` from `errors.ts` of the topic `hono`. With it, a
   failure is printed twice, once as text.

## The route pattern

```ts
matchedRoutes(c).find((route) => route.method !== "ALL")?.path;
```

1. **`routePath(c)` is wrong in a middleware.** It returns the pattern of
   the caller, `/*` (checked). A ready package for request metrics uses it
   and reported `/*` for every route (checked, `@hono/otel` 1.4.1).
2. **It must be read after `next()`.** Before it, the match of the handler is
   there too, but a 404 and a 405 cannot be told apart from a hit.
3. **No match gives `unmatched`,** and a 404 also the path, so that a broken
   link can be found. `/reset/<token>` is an address with a secret in it, and
   with a slash too many it is a 404: parts of 16 or more characters with a
   digit are written as `*`. A 405 has no path.
4. **The first match is the one that answers,** also with a `*` for the front
   end at the end. Register middleware with `app.use()`: one registered with
   `app.get()` is taken for the route.
5. **A route of `app.all()` is not seen,** because middleware has the method
   `ALL` too. Name the methods: `app.on(["GET", "POST"], path, handler)`.

## The outcome

| Outcome | When | Level |
| --- | --- | --- |
| `ok` | Status below 400 | `info` |
| `refused` | 4xx | `info` |
| `failed` | 5xx | `error` |
| `aborted` | The client left before the answer | `info` |

1. **`aborted` needs its own word.** The status of such a request is still
   200 or 504. Counted as a success it hides slow routes; counted as a
   failure it rings the alarm for closed laptops.
2. **A defect stays a defect.** When the handler threw something else than an
   abort, the outcome is `failed`, also when the client has left.
3. **504 of the time budget is `failed` without a stack.** Nothing in the
   code is broken; the number of them is the news. The limit of one outgoing
   call is not the signal of the request, so `onError` answers 500 for it:
   catch it and throw `new ApiError(504, "timeout", ...)`.

## The request id

1. `requestId()` of Hono takes an incoming `X-Request-Id` when it has at most
   255 characters out of letters, digits, `_`, `-` and `=`; otherwise it makes
   a UUID (checked with a space and with 300 characters).
2. **So a stranger can choose the id.** It is good for finding, not for
   proving, and two requests can share one. When a proxy of yours sets the
   header, let it overwrite what arrives.
3. The id goes back to the client in the header of the response. Show it on
   the error page: "Something went wrong, id e656070f". List the header in
   `exposeHeaders` when the front end is on another origin.
4. Pass the id on to a job that the request queues
   ([background-work.md](background-work.md)). Between services the trace
   context does this ([tracing.md](tracing.md)).

## What the event does not see

1. **A stream after its start.** `durationMs` ends when the handler returns.
   Log the end of a stream in its callback, with its own duration.
2. **A request Bun refuses before Hono:** a body above
   `maxRequestBodySize`, a broken request.
3. **Files served by Bun or by the proxy.** Their access log is the one of
   the platform.
4. **Work left running** after the answer. Await it, or make it a job.
5. **Quiet routes.** `/health`, `/ready` and the route for browser reports
   leave an event only when they are not `ok`. A check every five seconds is
   17,280 lines a day and process.

## Errors and fixes

| Symptom | Cause | Fix |
| --- | --- | --- |
| `route` is `/*` everywhere | `routePath(c)` | `routeOf(c)` of the template |
| `route` is `unmatched` for a route that works | `app.all()` | Name the methods with `app.on()` |
| A 500 without `err` | A handler returned `c.json(..., 500)` | Throw; only a thrown error has a stack |
| Two lines per failure | `onError` still logs | Delete the call |
| `requestId` is undefined | `requestId()` stands below the event | Register it first |
| A 405 is logged as 404 | `methodNotAllowed()` stands above the event and replaces the answer after the event was written | Move it below |
| No `trace_id` on the event | `traceRequests()` stands below the event | Move it above |
