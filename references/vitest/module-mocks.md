# Module mocks

Read this when a test must replace a module that the code under test
imports: a client of an outside service, a package with side effects, a
module that reads the machine. Spies on single functions, stubs of
globals and fake time are [test-doubles.md](test-doubles.md). Facts
checked on Vitest 5.1.2.

## Contents

- Decide first: is a module mock the tool
- How vi.mock works
- Writing one
- Partial mocks and spy mode
- Automocks and the __mocks__ folder
- vi.doMock and dynamic imports
- Limits
- Module mocks in browser mode
- Errors and fixes

## Decide first: is a module mock the tool

| Situation | Default |
| --- | --- |
| Your own code calls your own module | Pass the collaborator as a parameter; no mock |
| Your code imports a client of an outside service (mail, payments, a queue) | `vi.mock` of that client module, effect exports only |
| A third-party package with side effects at import, or one that reads the machine | `vi.mock` of the package |
| Global `fetch`, timers, dates, env | Not a module mock: [test-doubles.md](test-doubles.md) |
| You want to see that a real function was called, keeping its behaviour | `vi.mock(path, { spy: true })` |

A module mock replaces the module for the whole test file. Every test of
the file sees it, and the code under test can no longer reach the real
module. Mock the smallest module that holds the effect, and keep the
pure code beside it real.

## How vi.mock works

1. **`vi.mock` is hoisted**: Vitest moves the call above every import of
   the file, so the replacement exists before the code under test loads.
2. **Since 5.0 it must be written at the top level.** A call inside a
   `describe`, a test, a hook or a function is an error that names the
   call and its line ("was defined outside of the module's top level
   scope"). The same holds for `vi.unmock` and `vi.hoisted`.
3. Because of the hoisting, a factory cannot use variables of the file.
   Declare what the factory needs with `vi.hoisted`, which is hoisted too:

   ```ts
   const mocks = vi.hoisted(() => ({ send: vi.fn() }));
   vi.mock(import("./mailer.ts"), () => ({ sendWelcome: mocks.send }));
   ```

4. Vitest finds `vi.mock` by reading the file. `vi` must be imported from
   `vitest` in that file, under that name. A `vi` re-exported by a helper
   fails with a `ReferenceError`; a renamed one (`vi as v`) mocks nothing
   and says nothing.
5. The factory runs once per file and its result is cached until
   `vi.unmock` or `vi.doUnmock`.
6. With isolation on (the default), each test file has its own module
   registry, so a mock in one file does not reach another.

## Writing one

`templates/vitest/module-mock.test.ts` is the default form:

```ts
import { sendWelcome } from "./subject-mailer.ts";
import { signUp } from "./subject-signup.ts";

vi.mock(import("./subject-mailer.ts"), async (importOriginal) => ({
  ...(await importOriginal()),
  sendWelcome: vi.fn(),
}));

const send = vi.mocked(sendWelcome);
```

1. **Write the path as `import("./x.ts")`, not as a string.** The
   compiler checks it and types `importOriginal`. Measured: a string path
   that no longer matched the moved module mocked nothing, the real module
   ran, and the test passed; the `import()` form failed to compile.
2. **The path is resolved from the test file**, and aliases of the Vite
   config work. It must name the module that holds the export, as the code
   under test reaches it.
3. `vi.mocked(fn)` gives the imported binding the type of a mock, so
   `.mockResolvedValue` type checks against the real signature.
4. **A module with a default export needs a `default` key** in the
   factory's object. Without it, measured, the import fails with `No
   "default" export is defined on the "./x.ts" mock`.
5. Set the answer of a mocked function in each test that depends on it.
   `clearMocks` clears calls before each test but keeps an implementation
   that an earlier test set.

## Partial mocks and spy mode

1. **Partial**: spread `await importOriginal()` and replace only the
   effect exports, as above. The pure exports stay real, and the test does
   not restate them.
2. **Spy mode**: `vi.mock(import("./x.ts"), { spy: true })` keeps every
   export real and records the calls. Measured: `add(1, 2)` returned `3`
   and `toHaveBeenCalledWith(1, 2)` passed. Use it to check that a real
   collaborator was called, or to replace one export later in a test with
   `vi.mocked(fn).mockImplementation(...)`. The replacement lasts into the
   next tests, also with `restoreMocks: true`; `vi.mocked(fn).mockReset()`
   brings the real export back.

## Automocks and the __mocks__ folder

1. `vi.mock(path)` without a factory first looks for a `__mocks__` folder:
   next to the file for your own modules, at the project root for a
   package name.
2. Without one, Vitest automocks the module: every function returns
   `undefined`, class methods return `undefined`, and the exports are
   spies. Measured: `add(1, 2)` returned `undefined`.
3. **Prefer an explicit factory.** An automock makes every export return
   `undefined`, so a test can pass while the code took a path no real run
   takes. A `__mocks__` file is far from the test that relies on it.
4. Modules are never mocked automatically: without a `vi.mock` call, the
   `__mocks__` folder is not used.

## vi.doMock and dynamic imports

1. `vi.doMock` is not hoisted and affects only imports that happen after
   it: `await import("./x.ts")` in the test. Use it when one test of a
   file needs a module replaced and the others need it real.
2. `vi.doMock` returns a disposable: with `using` the mock is removed at
   the end of the block.
3. `vi.resetModules()` clears the module registry, so the next dynamic
   import evaluates the module again. Mocks stay registered.
4. `vi.importActual(path)` returns the real module from inside a test or
   a factory.

## Limits

1. **Calls inside the mocked module stay real.** When `foobar` calls `foo`
   in the same file, mocking `foo` changes only calls from outside. Split
   the module or pass the collaborator in.
2. Only `import` is mocked; `require` is not.
3. **A module that a setup file loaded keeps the imports it was loaded
   with.** `vi.mock` in the test file replaces the mocked module itself,
   but code that the setup file already imported still calls the real one.
4. A module mock tests the code against your idea of the other module.
   Keep one test that runs against the real thing at the border (a local
   server, a sandbox account), or the mock and the real module drift apart.

## Module mocks in browser mode

1. The module namespace is sealed in the browser: `vi.spyOn(mod, "fn")` on
   `import * as mod` throws. Use `vi.mock(path, { spy: true })` and
   `vi.mocked(fn).mockImplementation(...)`.
2. Since 5.1, Chromium serves mocks through import maps
   (`browser.importMapMocks`, experimental). A module that was imported
   before `vi.mock` registered it is now an error instead of a silent use
   of the original, and a factory may provide only the exports the
   original declares.
3. Since 5.0 an automock in the browser returns `undefined` from every
   export, as on Node; in 4.x it called the real code.

## Errors and fixes

| Symptom | Cause | Fix |
| --- | --- | --- |
| `... was defined outside of the module's top level scope` | `vi.mock` in a block (an error since 5.0) | Move it to the top level |
| The real module runs although it is mocked | String path does not match the imported module | `vi.mock(import("./path.ts"))`, the module the code imports |
| `ReferenceError` or `undefined` inside the factory | Factory uses a file variable; the call is hoisted | `vi.hoisted` |
| `Cannot access '__vi_import_0__' before initialization` | `vi` comes from a helper | Import `vi` from `vitest` |
| `No "default" export is defined on the ... mock` | Factory lacks `default` | Add `default` or spread `importOriginal()` |
| Mock has no effect on a call inside the same module | Internal reference | Split the module, or pass the function in |
| Code that a setup file imported still calls the real module | Loaded before the test file | Do not import that code in the setup file |
| Every export returns `undefined` | Automock (no factory, no `__mocks__`) | Write a factory, or `{ spy: true }` |
| `vi.spyOn` on a namespace throws in the browser | Sealed namespace | `vi.mock(path, { spy: true })` |
