# Test doubles: mocks, spies, timers, snapshots, DOM

Read this when a test replaces a function, a method or a module, controls
time, compares against a snapshot, or needs a DOM. The runner itself is in
[testing.md](testing.md). Facts checked on Bun 1.5.0.

## Contents

- Mock functions and spies
- Resetting mocks
- Module mocks
- Fake timers and system time
- Snapshots
- DOM tests
- Errors and fixes

## Mock functions and spies

1. `mock(impl)` and `spyOn(object, "method")` come from `bun:test`.
   `jest.fn` and `vi.fn` exist as globals too, but are separate functions:
   `vi.fn` follows Vitest rules, `mock` and `jest.fn` follow Jest rules.
   Pick one family per project.
2. `spyOn` calls through to the original by default. A spy on a namespace
   import (`import * as api`, `spyOn(api, "load")`) reaches every importer
   of that function.
3. `spyOn(obj, "prop", "get")` spies on a getter.
4. Helpers: `mockReturnValue`, `mockResolvedValue`, `mockImplementation`,
   `mockThrow`, `withImplementation`, `mock.calls`, `mock.results`,
   `toHaveBeenCalledWith`, `toHaveBeenCalledTimes`.
5. **Mock only what crosses a boundary** (network, clock, randomness, a
   slow service). A mock that returns the value the test then asserts
   proves only the mock.

## Resetting mocks

What each call undoes, observed in 1.5:

| Call | Recorded calls | Return value or implementation | Spied method |
| --- | --- | --- | --- |
| `m.mockClear()` | Cleared | Kept | Still mocked |
| `m.mockReset()` on `mock()` or `jest.fn()` | Cleared | **Removed: returns `undefined`**, even the implementation passed to `mock()` | - |
| `m.mockReset()` on a `bun:test` spy | Cleared | Returns `undefined`, does not call through | Still mocked |
| `m.mockReset()` on `vi.fn(impl)` or `vi.spyOn` | Cleared | Back to `impl` or the original | - |
| `m.mockRestore()` on a spy | - | - | **Original restored** |
| `mock.restore()` | **Kept** on plain mocks, cleared on spies | Kept on plain mocks | All spies restored |
| `mock.clearAllMocks()` | Cleared | Kept | Still mocked |

1. **Restore spies in `afterEach`** with `mock.restore()`, or set
   `restoreMocks = true` in `bunfig.toml`. Bun restores active spies at the
   end of each file anyway, but within a file a spy leaks into the next
   test.
2. A plain mock shared through a helper module keeps its return value and
   implementation across files. Create mocks inside the test or reset them
   in `beforeEach`.
3. `clearMocks`, `mockReset` and `restoreMocks` in `bunfig.toml` run
   before each test.

## Module mocks

1. `mock.module(specifier, factory)` replaces a module. `vi.mock` and
   `jest.mock` do too, and may use a `__mocks__` file instead of a factory.
2. **`mock.module` is not hoisted.** A static import above it has already
   run the real module and its side effects (a connection, an env read);
   later the bindings are updated to the mock. **Top-level `vi.mock` and
   `jest.mock` are hoisted**: the real module never runs. To stop side
   effects use a hoisted `vi.mock`/`jest.mock`, or `mock.module` in a
   preload. Hoisted factories cannot use variables of the file; use
   `vi.hoisted()`.
3. **`mock.restore()` does not undo a module mock.** Use `vi.unmock`,
   `jest.unmock`, or let the file end. After a hoisted `vi.mock` or
   `jest.mock`, unmock affects only a later `await import()`: bindings
   already imported stay mocked.
4. **Module mocks are removed when the file ends in 1.5**, in every mode:
   the next file gets the real module. Advice to "always use `--isolate`
   because `mock.module` leaks" is outdated. What still leaks:
   1. A module mock made in a preload applies to every file.
   2. A helper module that calls `mock.module` mocks for every file that
      imports it.
   3. State written into a mock that lives in a preload persists between
      files (fresh per file only with `--isolate`).
5. `vi.mock("pkg")` mocks only for the project's own code; code inside
   `node_modules` still gets the real package. `jest.mock` mocks
   for every importer; `mock.module` too, except a CommonJS package that
   loaded the module before the call: use a preload for that.
6. Partial mocks: the factory gets `importOriginal`; `vi.importActual()`
   and `jest.requireActual()` also work.
7. **An export missing in the factory of `mock.module` keeps the real
   implementation** when the module was already loaded (a static import), and
   is `undefined` when it was not. With `vi.mock` it is an error naming it.

## Fake timers and system time

1. `setSystemTime(date)` from `bun:test` sets `Date.now()` and `new
   Date()`; called with no argument it resets.
2. `jest.useFakeTimers()` or `vi.useFakeTimers()` fakes `setTimeout`,
   `setInterval`, `Date`, `performance` and `hrtime`. Not faked:
   `setImmediate` (unless using `vi` from `"vitest"`), `process.nextTick`,
   `queueMicrotask`. `Bun.sleep`, `AbortSignal.timeout` and `Bun.cron`
   follow the fake clock.
3. **Use the async variants for code that awaits between timers.**
   `advanceTimersByTime` does not run a timer scheduled after an `await`;
   `advanceTimersByTimeAsync` and `runAllTimersAsync` do. A retry loop
   with `await` between attempts needs them.
4. **Fake timers and system time are not reset between tests of a file**,
   only at the end of the file. Call `jest.useRealTimers()` and
   `setSystemTime()` in `afterEach`.
5. `runAllTimers` throws after 100,000 timers (10,000 for `vi`): an
   interval that reschedules itself forever needs `advanceTimersByTime`.
6. `vi.waitFor` and `expect.poll` wait in real time.

## Snapshots

1. `toMatchSnapshot()` writes `__snapshots__/<file>.snap`;
   `toMatchInlineSnapshot()` rewrites the test file on the first run. Use
   property matchers (`{ id: expect.any(Number) }`) for values that change
   between runs.
2. `bun test -u` (`--update-snapshots`) rewrites mismatches and adds new
   ones. **Never combine `-u` with `-t` or a file filter that runs only
   part of a file**: Bun keeps only the entries of the tests that ran and
   deletes the others from that `.snap` file, and the next full run
   fails under `CI` and elsewhere records the current output as new.
3. Under `CI` a new snapshot fails the test ([testing-in-ci.md](testing-in-ci.md)).
   An empty `.snap` file is still created: do not commit it alone.
4. Review a snapshot diff like code. An update accepted without reading it
   turns a regression into the expected value.
5. Jest and Vitest `.snap` files are read and written in their own format.

## DOM tests

1. **Built in since 1.5**: `bun add -d happy-dom`, then
   `[test] environment = "happy-dom"` (or `--environment=happy-dom`, or
   `jsdom`). One file can opt in with a `// @vitest-environment happy-dom`
   comment. Globals are restored after each file, so a file in the
   default environment sees no `document`.
2. The older preload with `GlobalRegistrator.register()` from
   `@happy-dom/global-registrator` still works. **Register before
   importing Testing Library**: a single preload that statically imports
   `@testing-library/dom` and then registers breaks `screen` ("a global
   document has to be available"), because static imports run first. Use
   two preload files, or `await import()` after `register()`.
3. Testing Library matchers: in a preload,
   `expect.extend(matchers)` from `@testing-library/jest-dom/matchers` and
   a cleanup in `afterEach`. Type them with `declare module "bun:test" {
   interface Matchers<T> extends TestingLibraryMatchers<...> {} }`.
4. jsdom lacks `ResizeObserver` and `scrollIntoView` (31.3); happy-dom 21
   has them. Stub in the preload only what is missing
   (`globalThis.X ??= ...`).
5. Type DOM globals with `/// <reference lib="dom" />` in the DOM test
   files. It brings DOM types into every file checked with them, which
   matters only when server code uses Bun-only options that DOM hides
   ([types-and-modules.md](types-and-modules.md)).
6. Vitest browser-mode tests still need Vitest; Vitest files with a
   happy-dom or jsdom environment run under `bun test`.

## Errors and fixes

| Symptom | Cause | Fix |
| --- | --- | --- |
| Mocked module's side effects still ran | `mock.module` after a static import | Hoisted `vi.mock`/`jest.mock`, or a preload |
| Module mock survives `mock.restore()` | Restore does not touch module mocks | `vi.unmock` with a new `import()`, or let the file end |
| A mock returns `undefined` after reset | `mockReset` removed the implementation | Set it again, or use `mockClear` |
| Spy still active in the next test | Not restored | `mock.restore()` in `afterEach` or `restoreMocks = true` |
| Timer never fires after `advanceTimersByTime` | Scheduled after an `await` | `advanceTimersByTimeAsync` |
| Next test sees a fake date | Timers not reset within the file | `useRealTimers()` and `setSystemTime()` in `afterEach` |
| Snapshots vanished after an update | `-u` together with `-t` | Restore the file, run `-u` on whole files |
| `a global document has to be available` | Testing Library imported before registering | Register in an earlier preload |
| `document is not defined` | Default environment | `environment = "happy-dom"` or a per-file comment |
