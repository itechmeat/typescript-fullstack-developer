# Fixtures and hooks

Read this when tests share setup, need a resource that must be cleaned
up (a folder, a server, a database, fake time), or when setup runs too
often, too rarely or in the wrong order. Facts checked on Vitest 5.1.2.

## Contents

- Choosing the tool
- Fixtures with test.extend
- Scopes
- Wrapping each test: aroundEach
- Hooks and their order
- Global setup and provide
- Rules
- Errors and fixes

## Choosing the tool

| Need | Default |
| --- | --- |
| A value or resource that some tests of a file need, with cleanup | A fixture (`test.extend`) |
| A resource that is expensive to create and safe to share in a file | A fixture with `scope: "file"` |
| Running each test inside something: a transaction, a context | `test.aroundEach` with a fixture |
| One process-wide resource: a database container, a server | `globalSetup` plus `provide` and `inject` |
| A side effect every test of the file needs undone | A hook (`afterEach`) |
| Plain data a test reads | A `const` in the test, or a builder function |

Prefer a fixture over a hook with a `let` variable: a fixture is set up
only for the tests that ask for it, is typed from its value, and its
cleanup runs even when the test fails.

## Fixtures with test.extend

The builder form (since 4.1) infers each fixture's type from its value.
`templates/vitest/fixtures.ts` is a working set.

```ts
import { test as base } from "vitest";

export const test = base
  .extend("tempDir", async ({}, { onCleanup }) => {
    const dir = await mkdtemp(join(tmpdir(), "subject-"));
    onCleanup(() => rm(dir, { recursive: true, force: true }));
    return dir;
  })
  .extend("store", ({ tempDir }) => openStore(tempDir));
```

1. **The first parameter is always destructured.** Vitest parses it to
   learn which fixtures a fixture or a test needs. `(_ctx, ...)` fails with
   `FixtureParseError: The 1st argument inside a fixture must use object
   destructuring pattern`; a fixture that needs nothing writes `({}, ...)`.
   The same holds for tests: `test("x", ({ store }) => ...)`, never
   `(context) => context.store`.
2. **Fixtures are lazy.** A fixture that no running test destructures is
   never created. Do not rely on a fixture for a side effect unless it is
   marked `{ auto: true }`.
3. **`onCleanup` may be called once per fixture.** Give each resource its
   own fixture, so each has its own cleanup and a failure to create the
   second does not leak the first.
4. **Cleanup order**: the cleanups of fixtures run after the test's
   `afterEach` hooks and after the cleanups returned by `beforeEach`.
5. A fixture can use only fixtures defined before it in the chain.
6. Tests import `test` from the fixture module and `expect` from
   `vitest`. Name the module after what it provides (`db-test.ts`), not
   after Vitest.
7. **Overrides**: `test.override("name", value)` (since 4.1) replaces a
   test-scoped fixture for one file or one `describe`. A file or worker
   fixture cannot be overridden inside a `describe`; mark it
   `{ injected: true }` and set the value per project with `provide`.

## Scopes

| Scope | Created | Can use |
| --- | --- | --- |
| `test` (default) | For each test that asks | Fixtures of every scope, and the test context |
| `file` | Once per file | `file` and `worker` fixtures |
| `worker` | Once per worker | `worker` fixtures only |

1. Every file runs in its own worker by default, so `file` and `worker`
   behave the same. They differ only with `isolate: false`, where a worker
   serves several files.
2. **A shared fixture must be one the tests cannot change**, or each test
   must undo its change (see aroundEach). A shared mutable fixture makes
   the result depend on the order of tests.
3. Under `vmThreads` and `vmForks` a `worker` fixture behaves like a
   `file` fixture.

## Wrapping each test: aroundEach

`test.aroundEach` (since 4.1) runs code around each test and receives the
fixtures. The usual case is a database transaction rolled back after each
test, with the connection as a `file` fixture:

```ts
export const test = base.extend("db", { scope: "file" }, async ({}, { onCleanup }) => {
  const db = await connectTestDatabase();
  onCleanup(() => db.close());
  return db;
});

test.aroundEach(async (runTest, { db }) => {
  await db.query("BEGIN");
  try {
    await runTest();
  } finally {
    await db.query("ROLLBACK");
  }
});
```

The hook must call `runTest()`. `db` is one connection, not a pool. Do not
pass `runTest` to a `transaction(callback)` helper: it commits when the
callback resolves, and `runTest` resolves even when the test fails. Code
under test that opens its own transactions needs savepoints here.
`aroundAll` does the same around a suite.

## Hooks and their order

Measured order for one test with two `beforeEach`, two `afterEach`, a
cleanup returned from the first `beforeEach`, and `onTestFinished`:

```
beforeEach 1, beforeEach 2, test, afterEach 2, afterEach 1,
cleanup of beforeEach 1, cleanup of test fixtures, onTestFinished
```

Fixtures with the scope `file` or `worker` are cleaned up later, after the tests that
use them.

1. `afterEach` hooks run in reverse order of declaration
   (`sequence.hooks: "stack"`, the default).
2. A `beforeEach` that returns a function registers it as the cleanup.
   Prefer that over a separate `afterEach`: setup and undo stay together.
3. `onTestFinished(fn)` inside a test registers a cleanup for that test
   only, also on failure. `onTestFailed(fn)` runs only on failure.
4. **A throwing `beforeAll` skips every test of its suite**: they are
   reported as skipped, the error is printed, and the run exits 1.
5. Hooks declared at the top of a file apply to every test of the file;
   hooks in a setup file apply to every test of every file.
6. Hook timeout: 10 000 ms on Node, 30 000 ms in browser mode
   (`hookTimeout`).

## Global setup and provide

`globalSetup` files run once in the main process, before any worker, and
their teardown after the last test. They share no variables with tests;
values cross over with `provide` and `inject` and must be serialisable.

```ts
// global-setup.ts
import type { TestProject } from "vitest/node";

export default async function setup(project: TestProject) {
  const server = await startTestServer();
  project.provide("serverUrl", server.url);
  return () => server.stop();
}

declare module "vitest" {
  export interface ProvidedContext {
    serverUrl: string;
  }
}
```

In a test: `const url = inject("serverUrl");` (typed by the declaration).
Global setup runs only when at least one test is queued. The root
`globalSetup` is not inherited by projects; it runs once for the run.

## Rules

1. **Setup a reader must see stays in the test.** The values that the
   assertion depends on are written in the test body, not hidden in a
   fixture or a `beforeEach` far above. A fixture provides resources;
   the test states the case.
2. **No shared mutable state between tests.** No `let` at the top of the
   file that one test sets and another reads. Order changes with
   `--sequence.shuffle`, `.only` and `--last-failed`.
3. **Every resource has a cleanup that runs on failure.** Fixture
   `onCleanup`, a cleanup returned from `beforeEach`, or `onTestFinished`.
   A cleanup at the end of the test body never runs after a failed
   assertion.
4. **Widen a scope only with a measurement.** A `file` or `worker` scope
   saves setup time and costs independence. Use it when the setup is
   expensive (a connection, a container) and the tests cannot change it.

## Errors and fixes

| Symptom | Cause | Fix |
| --- | --- | --- |
| `FixtureParseError: ... must use object destructuring pattern` | First parameter not destructured | `({ name }) =>`, or `({}, { onCleanup }) =>` |
| Fixture never set up | No running test destructures it | Destructure it, or `{ auto: true }` |
| `onCleanup can only be called once` | Two resources in one fixture | One fixture per resource |
| A `file` fixture has values from the previous test | Shared and mutable | `aroundEach` that undoes, or `test` scope |
| Every test of a suite skipped, error printed | `beforeAll` threw | Read the first error; fix the setup |
| A test sees data of another test | Top-level `let` or shared fixture | Move the value into the test or a fixture |
| `inject` returns `undefined` | `provide` not called, or wrong project | Provide in `globalSetup` or in the project's config |
