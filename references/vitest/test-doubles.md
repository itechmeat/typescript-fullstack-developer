# Test doubles: spies, stubs, fake time

Read this when a test replaces a function, a method, an environment
variable, a global or the clock, or when a test passes alone and fails
next to others. Replacing a whole module is
[module-mocks.md](module-mocks.md). Facts checked on Vitest 5.1.2.

## Contents

- What to replace
- Spies: vi.fn and vi.spyOn
- Answers per argument: vi.when
- Clear, reset, restore
- Environment variables and globals
- Classes
- Fake timers
- Dates and Temporal
- Waiting for a condition
- Errors and fixes

## What to replace

1. **Replace only what the test cannot run or control**: the network,
   the clock, randomness, a third-party service without a test mode.
   Run your own code for real; a double of your own module tests the
   double.
2. **Prefer a parameter to a patch.** A function that receives its
   collaborator (`sendWelcome`, `now`, `random`) is tested by passing a
   plain function. No hoisting, no restore, no leak.
3. **Type the double from the real thing**: `vi.fn<typeof fetch>()`,
   `vi.fn<(id: string) => Promise<User>>()`. When the real signature
   changes, the test stops compiling instead of passing on a stale shape.
4. A test that needs more than two or three doubles reports a design
   problem: the decision is tangled with the effects. Move the decision
   into a pure function and test that without doubles.

## Spies: vi.fn and vi.spyOn

1. `vi.fn(impl?)` makes a new function that records calls. Give it to the
   code as a parameter.
2. `vi.spyOn(object, "method")` wraps an existing method and keeps the
   real behaviour until told otherwise (`.mockReturnValue`,
   `.mockImplementation`). For a getter: `vi.spyOn(object, "prop", "get")`.
3. **`vi.spyOn` on a namespace import (`import * as mod`) changes only the
   calls that go through the namespace.** A call inside that module to its
   own export stays real: measured, `mod.foo()` returned the stub while
   `mod.foobar()`, which calls `foo` internally, did not. In browser mode
   the namespace is sealed and `vi.spyOn` on it throws. Pass the
   collaborator as a parameter, or see [module-mocks.md](module-mocks.md).
4. Assert calls with the most exact matcher:
   `toHaveBeenCalledExactlyOnceWith(args)` over `toHaveBeenCalled()`.
   A bare "was called" passes for a call with wrong arguments.
5. **Never assert only what the double was told to return.** A test that
   sets `mockReturnValue(5)` and checks that `5` came back tests Vitest.

## Answers per argument: vi.when

`vi.when` (new in 5.0) replaces hand-written `mockImplementation` with
argument checks:

```ts
const findUser = vi.fn<(id: number) => Promise<User>>();
const behaviour = vi
  .when(findUser, { onUnmatched: "throw" })
  .calledWith(1)
  .thenResolve(ada)
  .calledWith(2)
  .thenRejectOnce(new Error("timeout"));

// ... run the code ...
expect(behaviour).toHaveBeenExhausted();
```

1. Arguments match by deep equality and accept asymmetric matchers
   (`expect.any(Number)`).
2. **Use `onUnmatched: "throw"` for a stub of a dependency.** The default
   `"passthrough"` calls the original implementation; for a bare `vi.fn()`
   that returns `undefined`, so a call with unexpected arguments passes
   quietly.
3. `toHaveBeenExhausted()` takes the object `vi.when` returned, not the
   spy; on the spy it fails with "is not a `vi.when` instance".
4. Behaviours for the same arguments are used last in, first out;
   `{ times: n }` limits one.

## Clear, reset, restore

| Call | History | Implementation | Original method of a `vi.spyOn` |
| --- | --- | --- | --- |
| `mockClear()`, `vi.clearAllMocks()` | Cleared | Kept | Still replaced |
| `mockReset()`, `vi.resetAllMocks()` | Cleared | Back to the one passed to `vi.fn(impl)` | Still replaced |
| `mockRestore()` | Cleared | Back to the original | Put back |
| `vi.restoreAllMocks()` | **Kept** | Kept | Put back (spies of `vi.spyOn` only) |

1. **`clearMocks` is on by default since 5.0**: history is cleared before
   each test. A call made in `beforeAll` or at the top of the file is
   gone when the test asserts on it; make the call inside the test.
2. **`restoreMocks` is off by default.** Measured in 5.1.2: a
   `vi.spyOn(api, "get").mockReturnValue("fake")` in one test still
   answered `"fake"` in the next. Set `restoreMocks: true` in the config.
3. An implementation set with `mockReturnValue` on a `vi.fn` survives
   `clearMocks`. Set the behaviour in each test that depends on it.
4. With `test.concurrent`, the automatic clear and restore of one test
   affect the doubles of tests still running. Keep doubles out of
   concurrent tests, or give each test its own.

## Environment variables and globals

1. **`vi.stubEnv("API_URL", "http://x")`**, never `process.env.API_URL =`.
   With `unstubEnvs: true` the value is undone before the next test;
   without it, measured, it stays for the rest of the file.
   `vi.stubEnv` also changes `import.meta.env`.
2. **`vi.stubGlobal("fetch", fetchStub)`**, never `globalThis.fetch =`.
   With `unstubGlobals: true` the real global is back before the next
   test. `templates/vitest/subject-mailer.test.ts` stubs `fetch` this way.
3. For HTTP, stubbing `fetch` is enough for a client of one service. For
   many routes, use a request-mocking library at the network layer
   (described in the Vitest guide "Mocking Requests").

## Classes

1. `vi.fn(SomeClass)` and `vi.spyOn(obj, "SomeClass")` produce a mock
   class whose instances keep the prototype methods since 5.0: measured,
   `new (vi.fn(Dog))().speak()` returned `"bark"` and the instance was
   `instanceof Dog`. In 4.x these methods were `undefined`.
2. A mock implementation of a class must be a `class` or a `function`; an
   arrow function cannot be called with `new`.

## Fake timers

`templates/vitest/fake-time.test.ts` follows every rule below.

1. **Switch them on in `beforeEach` and off in `afterEach`.** Vitest does
   not undo `vi.useFakeTimers()` between tests: measured, the next test of
   the file still had fake timers and the fake date. (A new file starts
   with real timers, unless `isolate: false` reuses the worker.)
2. **Move time with the `Async` functions**: `advanceTimersByTimeAsync`,
   `runAllTimersAsync`, `runOnlyPendingTimersAsync`. A timer set after an
   `await` inside the code is not yet scheduled when the synchronous
   `advanceTimersByTime` runs; measured, it fired only with the async form.
3. **Attach the expectation of a rejection before moving time**:
   `const done = expect(promise).rejects.toThrow("down"); await
   vi.advanceTimersByTimeAsync(100); await done;`. Otherwise the promise
   rejects with no handler and the run reports an unhandled rejection.
4. `vi.runAllTimers()` with a `setInterval` throws "Aborting after running
   10000 timers, assuming an infinite loop" (`fakeTimers.loopLimit`). Use
   `advanceTimersByTime` or `runOnlyPendingTimers` for intervals.
5. **What is faked by default**: `setTimeout`, `setInterval`,
   `setImmediate` and their clear functions, `Date`, `performance`,
   `hrtime`, the animation and idle callbacks, and `Temporal` when it
   exists. Not `process.nextTick` and not `queueMicrotask`. Faking
   `nextTick` in the default `forks` pool throws.
6. **Imports from `node:timers` and `node:timers/promises` stay real**
   unless `fakeTimers.fakeNodeBuiltins` is `true` (5.1, off by default,
   planned to be on in the next major). Set it in the config when the
   code imports `setTimeout` from `node:timers/promises`.
7. `vi.useRealTimers()` discards every timer that was scheduled while
   time was fake.
8. `vi.setTimerTickMode("nextTimerAsync" | "interval", ms)` (4.1) lets
   time advance on its own, for code with long chains of timers. Prefer
   explicit steps: a test that names the time it waits is easier to read
   and fails at the right step.

## Dates and Temporal

1. Fix "now" with `vi.useFakeTimers({ now: new Date("2026-03-01T12:00:00Z") })`
   or `vi.setSystemTime(...)`. Write the instant in UTC with `Z`.
2. `vi.setSystemTime` without fake timers changes only `Date` (and
   `Temporal.Now`); timers stay real. `vi.useRealTimers()` puts the real
   date back.
3. Since 5.0 `Temporal.Now` follows the fake clock when `Temporal` exists:
   on Node 26 it does, on Node 24 it was `undefined` (both checked). The
   whole global is replaced, so read `Temporal` at the moment of use: a
   reference taken before the clock was faked (`const { Now } = Temporal` at
   the top of a module) keeps the real time (checked). Since 5.1
   `setSystemTime` also accepts a `Temporal.Instant` or
   `Temporal.ZonedDateTime`; the time zone of the run does not change.
4. A test about a date edge (end of month, a daylight saving switch)
   states the time zone it needs; the run's zone is fixed in the config
   ([setup-and-config.md](setup-and-config.md)).

## Waiting for a condition

1. `await expect.poll(() => read(), { timeout: 2000 }).toBe(value)` retries
   the callback until the matcher passes. Defaults: interval 50 ms,
   timeout 1000 ms. Since 5.0 it rejects when the time runs out (measured:
   about 1000 ms), and the callback receives an `AbortSignal`.
2. `await vi.waitFor(() => assertSomething(), { timeout, interval })`
   retries until the callback stops throwing; `vi.waitUntil` until it
   returns a truthy value. Since 5.1 both take `message`, which names the
   step in the error.
3. With fake timers on, `vi.waitFor`, `vi.waitUntil` and `expect.poll`
   advance the fake time themselves.
4. Never wait with a fixed real sleep (`await new Promise(r =>
   setTimeout(r, 500))`). It is slow when the condition is quick and
   flaky when the machine is slow. Poll for the condition, or use fake
   time.

## Errors and fixes

| Symptom | Cause | Fix |
| --- | --- | --- |
| A stub answers in the next test | `restoreMocks` off | `restoreMocks: true` |
| `expected "vi.fn()" to be called 1 times, but got 0 times` for a call made in `beforeAll` | `clearMocks` on since 5.0 | Make the call in the test |
| Stub of an export has no effect on a call inside the same module | Internal reference | Pass the collaborator as a parameter |
| `is not a vi.when instance` | Spy passed to `toHaveBeenExhausted` | Pass the object `vi.when` returned |
| Timer never fires after advancing time | Scheduled after an `await` | `advanceTimersByTimeAsync` |
| Next test sees a fake date | Fake timers not turned off | `vi.useRealTimers()` in `afterEach` |
| `Aborting after running 10000 timers` | `runAllTimers` with an interval | `advanceTimersByTimeAsync(ms)` |
| `sleep` from `node:timers/promises` waits for real | Node builtins not faked | `fakeTimers.fakeNodeBuiltins: true` |
| "is not supported in node:child_process" after `toFake: ["nextTick"]` | The `forks` pool needs the real `nextTick` | Do not fake `nextTick` |
| `expect.poll() ... didn't resolve in time` | Condition not met within `timeout` | Raise `timeout`, or fix the wait |
