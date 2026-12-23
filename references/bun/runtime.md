# Runtime: running code, watch modes, debugging

Read this when running a file or a script with Bun, choosing between watch
and hot mode, or attaching a debugger. Facts checked on Bun 1.5.0.

`.env` files, `bunfig.toml` and the variables Bun reads are in
[environment.md](environment.md).

## Contents

- Files, scripts and binaries
- Where flags go
- Several scripts and workspaces
- Watch and hot modes
- Auto-install
- Debugging and profiling
- Errors and fixes

## Files, scripts and binaries

`bun <name>` and `bun run <name>` look up a name in this order: a
`package.json` script, a source file, a binary in `node_modules/.bin`, and
(only `bun run`) a command on `PATH`. A path that starts with `./` or `/`
is always a file.

1. **Run files as `bun ./path.ts`, scripts as `bun run <name>`.** When a
   script and a file share a name (`hello.ts`), `bun run hello.ts` runs the
   script and `bun hello.ts` runs the file. Explicit forms remove the guess.
2. **A built-in command wins over a script of the same name with bare
   `bun`.** `bun build` is the bundler and `bun test` the test runner, even
   when `package.json` has `build` and `test` scripts. Use `bun run build`
   and `bun run test` for the scripts.
3. **`bun check`, `bun lint` and `bun fmt` do the opposite**: they run a
   script of that name when one exists. So no script is named `check`,
   `lint` or `fmt`: the type check is `typecheck`, the gate is `verify:fast`,
   `verify` and `verify:full`
   ([../quality-gates/pipeline.md](../quality-gates/pipeline.md)), lint and
   format are `lint:check`, `lint:fix`, `format` and `format:check`
   ([../lint-format/setup.md](../lint-format/setup.md)). The failure, run
   with Bun 1.5.0: with `"typecheck": "bun check"` next to a gate script
   named `check`, `bun run typecheck` ran the whole gate (format, lint,
   tests). Only the `bun check` nested inside the gate ran the built-in
   checker, so there was no loop, but every caller of the type check ran
   the tests too, and a lint failure stopped it before any type was
   checked. Bun
   1.3.14, which has no checker, ran `"check": "bun check"` as the script
   itself 356 levels deep, stopped on `E2BIG` and exited 0: a type check
   that checked nothing and passed. Tools that need the built-in whatever
   the scripts are call it with `--no-script`.
4. **`node` inside a script is real Node.js.** A script `node x.js` and a
   package CLI with a `#!/usr/bin/env node` shebang run under Node when it
   is installed. `bun --bun run <script>` and `bunx --bun <cli>` put a
   temporary `node` that points to Bun first on `PATH`, also for nested
   scripts. `[run] bun = true` in `bunfig.toml` does this for every
   `bun run`. When Bun runs as `node` it does not load `.env` files.
5. **Scripts run in the system shell** (`bash`, then `sh`, then `zsh`) on
   Linux and macOS, and in Bun Shell on Windows. `--shell=bun` or
   `[run] shell = "bun"` makes every platform use Bun Shell. A failing
   `pre<name>` script stops `<name>` and returns its exit code.
6. A missing script exits 1 with `error: Script not found "x"`; add
   `--if-present` where a missing script is fine. `bun run` alone lists the
   scripts.

## Where flags go

Bun's own flags go right after `bun` and before the file or script name.
Everything after the name goes to the program.

| Intent | Right | Wrong (flag goes to the program) |
| --- | --- | --- |
| Watch a script | `bun --watch run dev` | `bun run dev --watch` |
| Watch a file | `bun --watch src/app.ts` | `bun src/app.ts --watch` |
| Run a CLI on Bun | `bunx --bun vite` | `bunx vite --bun` |
| Type check first | `bun --check src/app.ts` | `bun src/app.ts --check` |
| Another config file | `bun --config=ci.toml test` | `bun -c ci.toml test` (`Cannot run "ci.toml"`) |

Write `--config=<path>` with `=`: with a space Bun takes the path as the
file to run and exits 1. A config passed this way replaces `bunfig.toml`,
it is not merged with it, and relative `preload` paths in it resolve
against the working directory.

`BUN_OPTIONS="--smol"` prepends flags to every Bun process, including Bun
processes started by Bun. Use it to give child processes a preload in
tests: `BUN_OPTIONS=--preload=./setup.ts`.

Other runtime flags worth knowing: `--smol` (smaller heap), `-r/--preload`,
`--conditions`, `-d/--define K:V`, `--drop=console`, `--cwd`,
`--unhandled-rejections=strict|throw|warn|none|warn-with-error-code`,
`--no-addons`, `--use-system-ca`, `--console-depth=<n>` (default 2).

## Several scripts and workspaces

1. `bun run a b` runs script `a` with the argument `b`. To run several
   scripts use `bun run --parallel a b` or `--sequential a b`; a glob such
   as `"build:*"` works. Output lines are prefixed with the script name.
2. Under `--parallel`, one failure sends SIGINT to the others and the run
   exits with the failing code. `--no-exit-on-error` lets the others
   finish; the exit code is still the failing one. A script of several
   commands (`a; b`) may not stop: it can run to its end first.
3. `bun --filter '<pattern>' <script>` runs a script in matching workspace
   packages, in dependency order. Patterns: a name glob (`@acme/*`; `core`
   does not match `@acme/core`), a path (`./packages/*`), relations
   (`web...` for web and its dependencies), `!` to exclude. No match exits
   1 unless `--if-present`.
4. Package-manager commands take `--filter` after the subcommand:
   `bun install --filter api`. `bun --filter api install` runs a script
   named `install`.
5. `--no-orphans` (or `[run] noOrphans = true`) makes Bun exit when its
   parent dies, even by SIGKILL, and kill all its descendants when it
   exits. Use it when Bun runs under a supervisor, a CI step or an agent
   that may be killed: without it, a killed parent leaves servers running.

## Watch and hot modes

| | `--watch` | `--hot` |
| --- | --- | --- |
| What happens on change | The process restarts (same pid, re-executed) | Modules re-run in the same process |
| `globalThis` | Reset | Kept |
| Module-level `let` state | Reset | Reset |
| Timers and listeners of the old code | Gone | **Keep running** |
| `Bun.serve` | Restarted | Handlers swapped, connections kept |
| Works for | `bun <file>`, `bun test`, `bun build` | `bun <file>` only; `bun test` and `bun build` run once and exit |

1. **Default to `--watch`.** A full restart cannot leak state. Use `--hot`
   only when a server or an expensive client must survive edits.
2. **Under `--hot`, clean up what the module starts.** Every reload adds a
   new `setInterval` and a new `process.on` listener next to the old ones.
   Keep long-lived objects in `globalThis.x ??= create()`, or clear them on
   reload. `Bun.cron()` jobs are the exception: Bun stops them before the
   reload.
3. **Only imported files are watched.** A file read with `fs` at run time
   (SQL migrations, templates, JSON) does not trigger a restart. Import it
   (`import sql from "./m.sql" with { type: "text" }`) or restart by hand.
4. `--watch` sends the signal named by `--watch-kill-signal` (default
   SIGTERM) before it restarts, so shutdown handlers run. `--no-clear-screen`
   keeps old output.
5. `--hot` is not browser hot module reloading. For the browser see
   [fullstack.md](fullstack.md). `bun --hot --check` behaves like `--watch`.
6. Both modes switch `Bun.serve` into development mode. Never use them to
   start a deployed server.

## Auto-install

When no `node_modules` folder exists in the importing file's folder or any
parent, Bun installs bare imports on the fly into its global cache, writes
nothing into the project, and picks the `package.json` range or `latest`.

1. **Turn it off in projects**: `[install] auto = "disable"` in
   `bunfig.toml`, or `--no-install`. With it on, a forgotten `bun install`
   or a typo in an import silently pulls `latest` from the registry: other
   tools then fail, and the code ran against a version nobody chose.
2. Any `node_modules` folder above the file, even an empty one, already
   disables it; the import then fails with `Cannot find package`.
3. Leave it on only for throwaway scripts. A configured security scanner
   also disables it.

## Debugging and profiling

1. `bun --inspect app.ts` opens a debugger on `127.0.0.1:6499` and prints a
   `https://debug.bun.sh/#...` link. `--inspect-wait` waits for a debugger
   before running; `--inspect-brk` also stops on the first line. The
   protocol is WebKit's: Chrome DevTools does not attach (it only opens heap
   snapshots).
2. Heap: `v8.writeHeapSnapshot()` from `node:v8` writes a `.heapsnapshot`
   for the Chrome DevTools memory tab. `--heap-prof`, `--cpu-prof` and
   their `-md` variants write profiles; the markdown ones are readable
   without a viewer.
3. Source maps for transpiled TypeScript are automatic: stack traces show
   `.ts` lines.
4. `bun repl` evaluates TypeScript with top-level await; `bun repl -p
   "<expr>"` prints one result without a session.

## Errors and fixes

| Symptom | Cause | Fix |
| --- | --- | --- |
| `--watch` or `--hot` has no effect | Flag written after the script or file name | Put it right after `bun` |
| `bun build` ignores the `build` script | Built-in wins with bare `bun` | `bun run build` |
| `bun check` or `bun run typecheck` runs the gate | A `check` script exists | Rename it `verify`; `bun check --no-script` reaches the built-in |
| A package CLI behaves like on Node | `#!/usr/bin/env node` shebang | `bunx --bun <cli>` or `bun --bun run <script>` |
| Env values missing | Started from a sub-folder, or read by a non-Bun command in a script | Start from the root, or `--env-file` |
| A `$` in a value disappears | Expansion, also inside single quotes | Escape it as `\$` |
| Duplicate timers or log lines after edits | `--hot` keeps old timers and listeners | Clean them up, or use `--watch` |
| Edits to a data file are not picked up | Only imported files are watched | Import it with `with { type: "text" }` |
| Preload from `bunfig.toml` does not run | Run from a sub-folder, or `--config` replaced the file | Run from the root; repeat `preload` in the other config |
| Import works for Bun but other tools fail | Auto-install fetched it, no `node_modules` | `bun install`; set `[install] auto = "disable"` |
