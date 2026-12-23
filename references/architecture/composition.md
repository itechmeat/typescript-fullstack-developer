# The composition root, and what holds for every request

Read this when wiring a new part, when choosing between a parameter and a
global, or when the same line appears in several handlers.

## Contents

- One place that knows everything
- No container
- What the root does, in order
- Lifetimes
- Cross-cutting concerns: one place each
- Middleware or function
- The front end has a root too
- Mistakes

## One place that knows everything

`compose.ts` creates adapters, gives them to use cases and gives those to the
application. It is the only file that names both a port and its technology.

```ts
export function compose(config: Pick<Config, "REQUEST_TIMEOUT_MS">) {
  const store = createMemorySubjectStore(() => crypto.randomUUID());
  const subjects = createSubjectUseCases({ store, now: () => new Date() });
  return {
    app: createApp({ requestTimeoutMs: config.REQUEST_TIMEOUT_MS, subjects }),
    settled: async (): Promise<void> => {},
    close: async (): Promise<void> => {},
  };
}
```

1. What the system is made of can be read in one file, in the order in which it
   is built.
2. Changing the store changes two lines here and nothing else.
3. A test builds the whole application without a port or an environment.

`main.ts` stays apart: it reads the environment, listens and handles signals. It
has no logic, because it cannot be tested without a process.

## No container

Dependencies are parameters of functions. A container that finds them by name or
decorator moves a missing dependency from the compiler to the first request, and
hides who uses what. The file above is long in a large system. That is honest:
split it by slice into functions, not into a framework.

For the same reason no module opens a connection when it is imported. An import
with an effect runs in every test, in every script and in an order nobody chose.

## What the root does, in order

1. Take the parsed configuration.
2. Create what is shared: the database, the log, the clock, the source of ids.
3. Create the adapters of each slice.
4. Create the use cases. A slice that needs another gets an adapter over its
   door here.
5. Create the application.
6. Return it with `settled`, which waits for work that no answer waited for, and
   `close`, which releases in the reverse order.

The clock and the source of ids are passed like any other effect. A use case that
calls `new Date()` cannot be tested on the last day of a month.

## Lifetimes

| Lifetime | Examples | Where |
| --- | --- | --- |
| Process | Pool, log, configuration | The root |
| Request | Request id, user, time budget | The context of the request, passed on as values |
| Call | A transaction | Inside the adapter |

A module variable that holds the current user is shared by all requests that run
at the same moment. It works with one user, on the machine of its author.

## Cross-cutting concerns: one place each

| Concern | Its one place | The slice still decides | Owned by the topic |
| --- | --- | --- | --- |
| Who is calling | Middleware that resolves the session | Nothing | auth |
| May they do this | A function `can(actor, action, target)`, called by the use case or the route that knows the target | The rule | auth |
| Input is valid | `validate(target, schema)` at the route | The schema, in the contract | zod, hono |
| Failure to response | `onError` | Its refusals and their codes | hono |
| One event per request | Middleware | Facts it adds | observability |
| Time budget, body limit, security headers | `app.ts` | A stricter one for its route | hono |
| Transactions | The adapter that saves | Nothing | database |

Two rules make "once" true:

1. **The safe case is the default.** A route is private unless it says that it
   is public. The other way round, the route that forgot is the open one.
2. **It is placed above the routes, and a test asks for all of them.** Walk
   `app.routes` and call each without a session; a list names the public ones. A
   route added next month is in the test without anybody thinking of it.

## Middleware or function

Middleware is for what holds for a whole group of routes and needs only the
request. It runs out of sight, so it does as little as possible.

A call in the code is for what depends on the data. "Is signed in" is
middleware. "Owns this document" needs the document: load it, ask `can`, go on.
A permission check in middleware that loads the document a second time answers a
question about another moment.

## The front end has a root too

`main.tsx` mounts, the application root gives the query client, the error
callbacks and the router. Slices receive nothing global except through these.

| Concern | One place |
| --- | --- |
| Requests: headers, time limit, parsing, error type | `shared/fetch-json.ts` |
| Server state | One `QueryClient` |
| Unexpected errors | The callbacks of the root, and a boundary per region |
| The session has ended | One handler for a 401, not one per query |

## Mistakes

| Mistake | What happens | Instead |
| --- | --- | --- |
| `export const db = new Database(...)` in a module | Tests open the real file, the order of imports matters | Create it in the root |
| `if (!user) return 401` in each handler | The twentieth handler forgets it | Middleware for the group |
| `try` and `catch` in each handler | Twenty shapes of errors | Throw or return a refusal; `onError` maps |
| A `Context` object with everything, given to every function | Each function depends on all | The two fields it uses |
| Logging in the domain | The rules depend on a tool | The use case returns facts; the edge logs |
