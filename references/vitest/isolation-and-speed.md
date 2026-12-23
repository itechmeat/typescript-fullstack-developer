# Isolation and speed

Read this when a suite is slow, when tests pass alone and fail together
(or the other way round), when choosing a pool, or before turning
isolation off. Facts checked on Vitest 5.1.2 on Node 26.15.1.

## Contents

- How a run is parallel
- Pools
- Isolation
- Concurrent tests in one file
- Finding where the time goes
- Making a suite faster
- Tests that depend on each other
- Errors and fixes

## How a run is parallel

1. **Files run in parallel, tests within a file run one after another.**
   `fileParallelism` is `true`; `maxWorkers` defaults to all cores but one
   in a single run and to half the cores in watch mode.
2. **Each file runs in a fresh worker by default** (`isolate: true`): its
   modules, globals and module mocks are its own. Two files cannot share
   state unless isolation is off.
3. Files that failed or ran long last time start first (the results cache
   in `node_modules/.vite/vitest`).
4. `VITEST_POOL_ID` and `VITEST_WORKER_ID` are 1-based since 5.0. Derive a
   per-worker database name or port from them, never from 0.

## Pools

| Pool | Each file runs in | Use |
| --- | --- | --- |
| `forks` (default) | A child process | The default: full Node, `process.chdir`, `TZ` from `test.env` |
| `threads` | A worker thread | Faster start when tests need no process APIs |
| `vmThreads`, `vmForks` | A VM context inside a reused worker | DOM-heavy suites, after measuring |

1. **Keep `forks`** unless `vitest doctor` measures a clear gain. It
   behaves like the app's Node process.
2. In `threads`, `process.chdir()` is not available and `TZ` set from a
   test or `test.env` does not change the time zone.
3. **The vm pools change object identity.** Errors and objects made by
   Node's built-in modules come from outside the sandbox: measured, an
   error thrown by `fs.readFileSync` gave `err instanceof Error === false`
   under `vmThreads` and `true` under `forks`. Code that checks
   `instanceof` across that border behaves differently than in
   production. The vm pools also hold modules in
   memory until a worker exceeds `vmMemoryLimit` and is recycled;
   `vmForks` recycles more cheaply than `vmThreads`.
4. A browser project runs in the browser, not in a Node pool.

## Isolation

1. **`isolate: false`** reuses a worker for several files: setup and
   imports are paid once per worker, which can make large suites much
   faster. The price: module state, top-level caches, singletons and
   monkey-patched globals carry from one file to the next.
2. **Turn it off only with evidence**: `vitest doctor` runs the suite with
   `isolate: false` twice in shuffled file order and does not recommend it
   when one of them fails. Two green runs are no proof: tests that share
   state can land on different workers. Also run `vitest run --no-isolate
   --maxWorkers=1`, then keep a shuffled run in CI (`--sequence.shuffle`).
3. To turn it off for part of the suite, give those files their own
   project with `isolate: false`.
4. `vmThreads` always isolates; `isolate: false` has no effect there.
5. Setup files run again before each file even with isolation off, but
   modules they import stay cached.

## Concurrent tests in one file

1. `test.concurrent`, `describe.concurrent` or `sequence.concurrent: true`
   run the tests of a file at the same time, at most `maxConcurrency` (5)
   at once. Use it only for tests that wait on I/O and share nothing.
2. **A concurrent test uses the `expect` of its context**:
   `test.concurrent("x", async ({ expect }) => ...)`. The global `expect`
   cannot tell concurrent tests apart for snapshots and for
   `requireAssertions`.
3. The automatic `clearMocks`, `restoreMocks` and `unstubEnvs` run when
   any test, or a retry of one, starts, so they act on the doubles of tests
   still running.
   Concurrent tests use no shared doubles and no `vi.stubEnv`.
4. `concurrent: false` on a test or suite opts it out; the old
   `test.sequential` and `describe.sequential` were removed in 5.0.

## Finding where the time goes

1. **Read the `Duration` line** (shares added in 5.0):
   `Duration 3.76s (environment 79%, import 13%, transform 6%, tests 1%,
   setup 1%)`.

   | Largest share | Meaning | Lever |
   | --- | --- | --- |
   | `environment` | Creating jsdom or happy-dom per file | Browser mode for components, Node for the rest, or a vm pool |
   | `import` | Evaluating modules per file, often through barrel files | Import from the module, not from an `index.ts` that re-exports everything; `isolate: false` |
   | `transform` | Vite transforming files | `fsModuleCache` (on by default since 5.0) keeps them across runs |
   | `setup` | Setup files per file | Move expensive setup to `globalSetup` or a `file` fixture |
   | `worker` | Starting workers | Fewer, larger workers; `isolate: false` |
   | `tests` | The tests themselves | Configuration will not help; see below |

2. **`vitest doctor`** (5.0) runs the suite under alternative pools,
   isolation and worker counts and recommends one when it is more than
   10% faster. It needs a passing suite and runs it several times. On the
   template project it measured all candidates within 2% and recommended
   keeping the defaults.
3. Since 5.0 Vitest prints a hint after the summary when its timings show
   a faster configuration (`experimental.diagnostics`, on by default).
4. Tests slower than `slowTestThreshold` (300 ms) are marked in the
   default reporter. `scripts/vitest/report-summary.ts` lists the slowest
   from a JSON report.

## Making a suite faster

In order of how much they usually give:

1. **Fewer, stronger tests.** Twenty example tests that restate a law cost
   twenty runs; one property test covers more ([suite-size.md](suite-size.md)).
2. **No real waiting.** Fake timers instead of sleeps, `expect.poll`
   instead of fixed delays ([test-doubles.md](test-doubles.md)).
3. **The right environment.** Pure logic on Node; DOM emulation only where
   a browser test is not worth it; one browser project for components.
4. **Shared expensive resources**: a database or server per run
   (`globalSetup`) or per file (a `file` fixture), with each test
   undoing its writes (`aroundEach` with a transaction).
5. **Only the affected tests while editing**: `--since-last-run`
   ([running-and-filtering.md](running-and-filtering.md)).
6. **Configuration**, after measuring: pool, isolation, workers.
7. **Shards in CI** when one machine is the limit
   ([ci-and-flaky.md](ci-and-flaky.md)).

## Tests that depend on each other

Symptoms: a test passes alone and fails in the suite, fails only after a
certain file, or changes result with `.only`.

1. Run the file in shuffled order to expose an order dependency:
   `vitest run <file> --sequence.shuffle`, and with a fixed seed to
   reproduce it: `--sequence.seed=<n>`.
2. Look for: a top-level `let`, a shared fixture that a test mutates, a
   spy or stub not restored, fake timers not turned off, a module-level
   cache in the code under test, `process.env` written directly.
3. `--detectAsyncLeaks` (slow, for debugging) lists timers, sockets and
   other handles still open after a file ends, with the line that created
   them.
4. Fix the leak at its source. Do not order tests or turn isolation on
   for one file to hide it.

## Errors and fixes

| Symptom | Cause | Fix |
| --- | --- | --- |
| Passes alone, fails in the suite | Shared state between tests | Shuffle, find the leak, restore it |
| `err instanceof Error` is false | vm pool, error from a Node module | `forks` or `threads`; compare by `name` or `code` |
| Process APIs missing (`chdir`) | `threads` pool | `forks` |
| Per-worker database `test_0` not found | Ids 1-based since 5.0 | Start from 1 |
| Suite slower after adding DOM tests | Environment created per file | Browser project for components |
| `isolate: false` made tests fail at random | Module state shared across files | Revert, or fix the shared state first |
| Snapshot or assertion count attributed to the wrong test | Global `expect` in concurrent tests | `expect` from the test context |
