# Files, the shell and child processes

Read this when reading or writing files, running shell commands from
TypeScript, starting child processes, parsing command-line arguments, or
handling signals. Facts checked on Bun 1.5.0 on Linux.

## Contents

- Reading and writing files
- Incremental writes
- What stays with `node:fs`
- The shell `Bun.$`
- Child processes with `Bun.spawn`
- `Bun.$` or `Bun.spawn`
- Command-line arguments, stdin and signals
- Errors and fixes

## Reading and writing files

1. `Bun.file(path)` is lazy: nothing is read until `.text()`, `.json()`,
   `.bytes()`, `.arrayBuffer()` or `.stream()`. A relative path resolves
   from the working directory, not from the module: anchor package files
   with `new URL("./data.json", import.meta.url)` or `import.meta.dir`.
2. **A missing file rejects with `ENOENT` when read.** `.exists()` returns
   `false` and `.size` returns 0 for it. Catch the error by `code ===
   "ENOENT"` or check `exists()` first.
3. **`.exists()` is `false` for a directory.** Test for a directory with
   `node:fs` `stat`.
4. Invalid JSON rejects `.json()` with a `SyntaxError` that does not name
   the file: add the path to the error yourself.
5. `.size` is cached on the `BunFile` object. After a write, create a new
   `Bun.file()` to see the new size.
6. **`Bun.write(path, data)` creates missing parent folders**, replaces the
   whole file and returns the number of bytes written. `data` may be a
   string, bytes, a `Blob`, a `Response`, a `ReadableStream` or another
   `BunFile` (`Bun.write(dest, Bun.file(src))` copies with a fast system
   call).
7. To transform a file in place, read it fully first: `Bun.write` empties
   the destination before a stream built from the same file is read.
8. **`file.delete()` rejects with `ENOENT` on a missing file.** For "remove
   if present" use `rm(path, { force: true })` from `node:fs/promises`.
9. `Bun.stdout`, `Bun.stderr` and `Bun.stdin` are files:
   `await Bun.write(Bun.stdout, text)`.

## Incremental writes

`file.writer()` returns a sink with `write()`, `flush()` and `end()`.

1. **It does not create missing folders** (throws `ENOENT`) and **does not
   truncate an existing file**: writing `"X"` over `"abc"` leaves `"Xbc"`.
   Create the folder and delete the old file first.
2. Call `end()` when done: it flushes the rest and closes the file.
3. There is no Bun-native append. Use `appendFile` from
   `node:fs/promises`.

## What stays with `node:fs`

Folders (`mkdir`, `readdir`, `rm -r`), `stat`, permissions, links,
watching (`fs.watch`) and appending. `Bun.file` has no folder API. Code
that must also run on Node uses `node:fs` throughout.

## The shell `Bun.$`

```ts
import { $ } from "bun";

const branch = await $`git rev-parse --abbrev-ref HEAD`.text();
const result = await $`grep -c -- ${pattern} ${file}`.nothrow().quiet();
if (result.exitCode > 1 || result.stderr.length > 0) throw new Error(result.stderr.toString());
```

1. `Bun.$` is Bun's own bash-like interpreter, not the system shell. It
   has built-in `cd`, `ls`, `rm`, `mkdir`, `mv`, `echo`, `which` and a few
   more on every platform; other commands (on Linux also `cat`) come from
   `PATH`.
2. **A non-zero exit throws a `ShellError`** with `exitCode`, `stdout` and
   `stderr`. Commands that use exit codes as answers (`grep` exits 1 for
   "no match", `diff` for "different") need `.nothrow()` and a check of
   `exitCode`. `$.throws(false)` changes the default for all later
   commands.
3. **A command that is never awaited does not run.** Always `await` it, or
   call `.text()`, `.json()` or `.lines()`.
4. **Interpolated values are escaped**: `${"a b; rm -rf /"}` is one literal
   argument, and an array gives one argument per element. Escaping does
   not stop a value from being read as a flag: validate it, or put `--`
   before user values of an external command. The built-in `rm`, `ls`,
   `mkdir`, `mv` and `touch` reject `--`: pass a path that starts with
   `./` or `/`. Never pass user input through `{ raw: ... }` or
   `bash -c "${input}"`.
5. Output prints to the terminal unless `.quiet()`; `.text()` and `.json()`
   are quiet. `.lines()` yields a trailing empty string when the output
   ends with a newline.
6. **`.env(obj)` replaces the whole environment**, so `HOME` and `PATH`
   disappear. Pass `{ ...process.env, NAME: "value" }`. The default
   environment is the live `process.env`. `.cwd(dir)` sets the folder.
7. A missing command exits 1 with `bun: command not found: <name>` on
   stderr: where 1 is also an answer, as in `grep`, check `stderr` too.
8. Inside the template, `` `cmd` `` substitution does not work; use
   `$(cmd)`.
9. `bun ./script.sh` runs a shell file through Bun Shell, also on Windows.

## Child processes with `Bun.spawn`

```ts
const proc = Bun.spawn(["git", "status", "--short"], {
  cwd: repo,
  stdout: "pipe",
  stderr: "pipe",
  timeout: 10_000,
});
const [out, err] = await Promise.all([proc.stdout.text(), proc.stderr.text()]);
const code = await proc.exited;
if (code !== 0) throw new Error(`git failed (${code}): ${err}`);
```

1. **Defaults**: stdin `"ignore"`, stdout `"pipe"`, stderr `"inherit"`
   (`proc.stderr` is undefined until you ask for `"pipe"`). `spawnSync`
   pipes both outputs.
2. **A missing executable throws synchronously** (`Executable not found in
   $PATH`); a missing `cwd` too. Put the `spawn` call itself inside
   `try`.
3. **A non-zero exit does not throw.** Check `await proc.exited`.
4. **After a timeout or a signal, `exited` resolves to 128 plus the signal
   number** (143 for SIGTERM, 137 for SIGKILL), while `proc.exitCode` is
   `null` and `proc.signalCode` names the signal. `timeout`, `killSignal`
   and `signal` (an `AbortSignal`) stop the child.
5. **`env` replaces the environment, and the default is the environment as
   it was at startup**: a value assigned to `process.env` later does not
   reach the child. Pass `env: { ...process.env, NAME: "value" }`.
   (`Bun.$` sees later assignments.)
6. Read stdout and stderr together with `Promise.all`; reading one after
   the other can stall when the other pipe fills.
7. `maxBuffer` kills the child when output passes the limit.
8. `ipc(message)` with `serialization: "advanced"` (default) passes Maps
   and Dates between Bun processes; use `"json"` for a Node child.
9. `terminal: { cols, rows, data }` gives the child a pseudo-terminal, for
   programs that behave differently without one.
10. `await using proc = Bun.spawn(...)` kills the child when the scope
    ends. A parent waits for its children unless `proc.unref()`.
11. `Bun.which("git")` returns the path or `null`: check tools before
    using them.

## `Bun.$` or `Bun.spawn`

| Need | Use |
| --- | --- |
| Build scripts, short commands, pipes, globs, redirects | `Bun.$` |
| Exact argv without any shell parsing | `Bun.spawn` |
| Streaming output, stdin input, long-running children | `Bun.spawn` |
| Timeouts, kill signals, IPC, a pseudo-terminal | `Bun.spawn` |
| Code shared with Node, `fork()` | `node:child_process` |

Both replace `execa`, `zx`, `shelljs`, `cross-env` and `rimraf` in a Bun
project.

## Command-line arguments, stdin and signals

1. `Bun.argv` is `[bun path, script path, ...args]`. Pass
   `Bun.argv.slice(2)` to `util.parseArgs({ args, options,
   allowPositionals: true })`; passing the whole array makes the two paths
   positionals.
2. Read all of stdin with `await Bun.stdin.text()`, or lines with `for
   await (const line of console)` (the last line may be empty).
3. **A process killed by a signal with no listener runs no `exit` or
   `beforeExit` handler.** Listen for `SIGTERM` and `SIGINT`, clean up,
   then call `process.exit()` yourself.
4. Guard a CLI's main code with `if (import.meta.main)` so tests can import
   its functions.

## Errors and fixes

| Symptom | Cause | Fix |
| --- | --- | --- |
| `ENOENT: no such file or directory, open '...'` on read | File missing, or path relative to the wrong folder | Check `exists()`; anchor with `import.meta.dir` |
| `exists()` is false for a folder that exists | It tests files only | `stat` from `node:fs` |
| Old bytes left at the end of a file | `writer()` does not truncate | Delete or `Bun.write(path, "")` first |
| `ShellError: Failed with exit code 1` from `grep` | Non-zero exit throws | `.nothrow()` and check `exitCode` and `stderr` |
| Shell command silently did nothing | Not awaited | `await` it |
| `HOME` or `PATH` missing in a child | `env` replaced the environment | Spread `process.env` |
| Child does not see a variable set at run time | Default env is the startup copy | Pass `env` explicitly |
| `Executable not found in $PATH` uncaught | `spawn` throws synchronously | `try` around the call; `Bun.which` first |
| Exit code 143 but `exitCode` is null | Killed by a timeout or signal | Read `signalCode` |
| Positionals contain the script path | Whole `Bun.argv` passed | `Bun.argv.slice(2)` |
