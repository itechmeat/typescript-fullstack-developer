# Async code

Read this when writing or reviewing promises, `async` functions,
cancellation, timeouts, parallel work or resources that must be released.

Helpers for the patterns below: `templates/typescript/async.ts`.

## Contents

- Every promise has an owner
- `async` functions
- Sequential or parallel
- Cancellation and timeouts
- Releasing resources
- Events, streams and iteration
- Shared state between awaits
- In tests

## Every promise has an owner

A promise that nobody awaits fails silently, or crashes the process later
with an unhandled rejection far from the cause. Every promise is awaited,
returned to a caller who awaits it, or given a handler on the same line.

- The common leak is an async function passed where a `void` callback is
  expected: `items.forEach(async (item) => { ... })`, an event listener,
  `setTimeout`. The caller ignores the returned promise. Use a `for...of`
  loop with `await`, or handle the rejection inside the callback.
- Work that is meant to run in the background is started in one named
  place that keeps the promise, attaches a handler that reports the
  failure, and can wait for it at shutdown. `void task()` alone states the
  intention and handles nothing.
- A lazy `import()` is a promise like any other.
- Turn on the lint rule that reports floating promises when the linter of
  the project has type information.

## `async` functions

- A function that returns a promise is declared `async`. Then a
  synchronous throw inside it becomes a rejection, and callers have one
  failure path to handle and not two.
- `return await inner()` inside `try` is required for the `catch` to see
  the rejection. Outside a `try` the `await` is optional; keeping it gives
  a better stack trace.
- Do not wrap a promise in `new Promise`. The constructor is for turning a
  callback interface into a promise, and `Promise.withResolvers()` is the
  clearer form for that.
- `async` belongs to the contract. An interface method that is async stays
  async in an implementation that happens to need no `await` today.
- `Promise.try(fn)` starts a function that may be sync or async and gives
  one promise for both outcomes.

## Sequential or parallel

| Need | Write |
| --- | --- |
| Steps that depend on each other | `await` one after another |
| Independent work, the first failure stops the step | `await Promise.all([...])` |
| Independent work, every outcome is wanted | `Promise.allSettled`, then look at every rejection |
| Many items, a limit on how many run at once | A bounded pool: `mapLimit` in the template |
| The first to finish wins | `Promise.race`, and cancel the losers with a signal |

- `await` inside a loop is sequential. That is right when order matters or
  the target must not be flooded, and slow by accident otherwise.
- `Promise.all` over a large input starts everything at once. For network
  calls and file handles use a limit.
- `Promise.all` rejects on the first failure and leaves the other work
  running. Pass a signal so the rest can stop.
- After `Promise.allSettled`, a rejection that is not looked at is a
  swallowed error.

## Cancellation and timeouts

`AbortSignal` is the one cancellation mechanism. Every function that waits
on something outside the process takes an optional `signal` and passes it
on: `fetch`, timers, listeners, child processes, database calls.

- A timeout that only stops waiting leaves the work running. Use
  `AbortSignal.timeout(ms)` and hand the signal to the work, so the work
  itself stops.
- Combine a caller's signal with a timeout through
  `AbortSignal.any([outer, AbortSignal.timeout(ms)])`.
- Cancellation arrives as a rejection with the reason of the signal:
  `AbortError` from `abort()`, `TimeoutError` from `AbortSignal.timeout`,
  any other value from `abort(reason)`. Recognise it by `signal.aborted`,
  not by the name alone, and treat it as a normal outcome of the caller's
  decision, not as a failure to report.
- A long loop of synchronous work checks `signal.throwIfAborted()` between
  steps.
- A listener registered with `{ signal }` is removed when the signal
  aborts. Use it wherever a listener must not outlive the work it serves.
- Give every outgoing network call a time limit. The default of most
  clients is to wait without one.

## Releasing resources

A resource with a release step (a file handle, a lock, a connection, a
temporary folder, a subscription) implements `Symbol.dispose` or
`Symbol.asyncDispose` and is bound with `using`:

```ts
{
  await using connection = await pool.acquire();
  await connection.query(statement);
} // released here, also when the query throws
```

- `using` releases at the end of the block in reverse order of
  declaration, on every path. It replaces `try` with `finally` and cannot
  be forgotten on an early return.
- `DisposableStack` and `AsyncDisposableStack` collect several resources
  that are acquired step by step.
- A release that can fail must not hide the error of the body. With
  `using` the runtime reports both, as a `SuppressedError`.

Check that the target runtime supports the syntax. Bun 1.5 runs it as it
is.

## Events, streams and iteration

- Replies that arrive as events are matched to their request by an id,
  not by arrival order.
- Prefer an async iterator (`for await ... of`) over hand-written event
  bookkeeping for a stream of values. Leaving the loop early runs the
  cleanup of the iterator.
- `Array.fromAsync` collects an async iterable into an array.
- A stream that is created and not consumed or cancelled holds its
  source open.

## Shared state between awaits

Every `await` is a point where other code runs. A value read before an
`await` may be stale after it.

```ts
if (!cache.has(key)) {
  cache.set(key, await load(key)); // two callers both see "no entry" and both load
}
```

- Store the promise, not the result, so the second caller awaits the same
  work: `cache.set(key, load(key))`, with removal on rejection.
- Read, compute and write without an `await` in between when the three
  must be one step.
- The ordering of async work that finishes in an unexpected order is a
  statement that can be checked with generated schedules:
  [../formal-verification/stateful-and-races.md](../formal-verification/stateful-and-races.md).

## In tests

- Await the thing that produces the value: the promise, the event, the
  condition. A fixed `sleep` in a test is either too short on a slow
  machine or slows every run.
- `await expect(promise).rejects...` needs its `await`. Without it the
  runner decides what happens: Vitest 5 fails the test, Bun 1.5 waits for
  the assertion, another runner can pass before it ran.
- Time-dependent code takes its clock as a parameter, so a test moves time
  and does not wait for it.
