# Executables: `bun build --compile` and `bun compile`

Read this when shipping a program as one file that needs no Bun installed:
a CLI, a server binary, a cross-platform release. Facts checked on Bun
1.5.0 on Linux x64.

## Contents

- Which command
- Building
- Cross-compiling
- Embedding files
- What works inside an executable
- Configuration files at run time
- Bytecode
- Source maps and stack traces
- Errors and fixes

## Which command

| | `bun build --compile` | `bun compile` |
| --- | --- | --- |
| Status | Stable | Experimental |
| What it is | Bundled JavaScript plus the Bun runtime | `bun build --compile --aot`: machine code |
| Type check | No | Yes, stops on type errors |
| Cross-compiling | Yes, with `--target` | No, host platform only |
| Macros | Yes | Refused |
| `.env` and `bunfig.toml` at run time | Loaded from the working directory | Not loaded |
| Hello-world size on linux-x64 | about 161 MB (89 MB with `--trim`) | about 70 MB |

1. **Use `bun build --compile` for releases and for every non-host
   platform.** Use `bun compile` only after checking its limits in the
   documentation of the installed version.
2. **`bun compile` runs a `compile` script when `package.json` has one**,
   with your arguments appended. Pass `--no-script` to get the compiler.
3. `bun compile` without an entry takes `package.json` `bin`, then
   `module`, `main`, then `index.ts`.

## Building

```bash
bun build --compile --minify --sourcemap ./src/cli.ts --outfile dist/mycli
```

1. Output name: the entry's base name, or the folder name for an
   `index.ts` entry. Set `--outfile`.
2. `--compile` does not accept `--outdir` (except for a standalone HTML
   page), `--public-path` or `--no-bundle`.
3. **`process.env.NODE_ENV` is fixed at build time** to `"production"`.
   `NODE_ENV=staging ./mycli` does not change `process.env.NODE_ENV` in the
   program. Build with `--development` for a development binary, or read a
   variable of your own.
4. `--compile-exec-argv="--smol"` bakes runtime flags in;
   `BUN_OPTIONS="--smol" ./mycli` adds them at run time without a rebuild.
5. `process.argv` inside an executable is `["bun", "/$bunfs/root/<name>",
   ...args]`: slice from 2 as usual.
6. `--trim` (experimental) removes unused Bun and Node APIs and the bundled
   `bun` command; it also stops `bunfig.toml` loading.
7. `BUN_BE_BUN=1 ./mycli` runs the embedded `bun` command instead of the
   program (not with `--trim` or `bun compile`).
8. In `Bun.build`: `compile: { outfile, target, execArgv, autoloadDotenv,
   autoloadBunfig, ... }`.

## Cross-compiling

1. Targets: `bun-linux-x64`, `bun-linux-arm64`, `bun-linux-x64-musl`,
   `bun-linux-arm64-musl`, `bun-windows-x64`, `bun-windows-arm64`,
   `bun-darwin-x64`, `bun-darwin-arm64`. `-baseline` and `-modern`
   suffixes exist; in 1.5 `-baseline` downloads a separate runtime.
2. A non-host target downloads its runtime (70 to 80 MB) once into
   `~/.bun/install/cache`. Cache that folder in CI, or the build downloads
   it every time.
3. Use a `-musl` target for Alpine and install its C++ runtime in the
   image: `RUN apk add --no-cache libstdc++`. A glibc executable needs
   `libc.so.6` and its loader: it fails in a `FROM scratch` image with
   `exec ...: no such file or directory`; a distroless base works.
4. A Windows target from Linux writes `<name>.exe`. Of the Windows
   metadata flags only `--windows-hide-console` works when cross-compiling;
   `--windows-title`, `--windows-icon` and the others need a Windows host.
5. macOS executables must be signed to run without a Gatekeeper warning:
   `codesign --deep --force --sign "<identity>"` with the JIT entitlements
   listed in the documentation. This was not run here.

## Embedding files

1. `import icon from "./icon.png" with { type: "file" }` embeds the file;
   `icon` is a path under `/$bunfs/root/` readable with `Bun.file()` or
   `node:fs`. Embedded files are read-only.
2. `--asset ./public` embeds a whole folder under its name
   (`/$bunfs/root/public/...`). With `bun build --compile` a single
   `--asset ./a/config.json` lands at the root as `config.json`.
3. `Bun.embeddedFiles` lists embedded files as blobs with `.name`.
   `Bun.isStandaloneExecutable` is `true` inside an executable.
4. `--asset-naming="[name].[ext]"` drops the hash from embedded names.

## What works inside an executable

1. **A worker file must be an extra entry point**:
   `bun build --compile ./main.ts ./worker.ts --outfile app`. Otherwise
   `Could not find the entry point "/$bunfs/root/worker.ts"` at run time.
   `new Worker("./worker.ts")` is looked up in the working directory, so it
   still works in the source folder and fails elsewhere, also silently: test
   the binary from another folder.
2. `import()` of a file that was not embedded loads it from disk relative
   to the working directory.
3. `__dirname` and `__filename` keep the paths of the build machine;
   `import.meta.dir` is `/$bunfs/root`. Locate files next to the binary
   with `process.execPath`.
4. Native `.node` addons are written to a temporary folder at run time;
   set `BUN_TMPDIR` when the temporary folder is `noexec`.
5. Under `bun compile` (AOT): built-ins are read-only, `require.cache`
   edits and require hooks do nothing, `debugger` statements are ignored.

## Configuration files at run time

| File | `bun build --compile` | `bun compile` | Flag |
| --- | --- | --- | --- |
| `.env` | Loaded | Not loaded | `--compile-autoload-dotenv` / `--no-compile-autoload-dotenv` |
| `bunfig.toml` | Loaded | Not loaded | `--compile-autoload-bunfig` / `--no-...` |
| `tsconfig.json` | Not loaded | Not loaded | `--compile-autoload-tsconfig` |
| `package.json` | Not loaded | Not loaded | `--compile-autoload-package-json` |

1. **They are read from the working directory, not from the folder of the
   executable.** The same binary behaves differently depending on where it
   is started.
2. **For a production binary pass `--no-compile-autoload-dotenv
   --no-compile-autoload-bunfig`** unless run-time configuration from those
   files is intended. Otherwise a stray `.env` in the start folder changes
   the program.

## Bytecode

1. `--bytecode` stores precompiled bytecode for faster startup. It needs
   `--target=bun`.
2. **Bytecode defaults to CommonJS**, where top-level await fails. With
   top-level await write `--compile --bytecode --format=esm`. ESM bytecode
   without `--compile` is refused: `ESM bytecode requires --compile`.
3. Without `--compile` the output is `x.js` plus `x.js.jsc`; ship both.
   The `.jsc` file is tied to the Bun version and is silently ignored by
   another version.
4. `--bytecode` cannot be combined with `bun compile` (AOT).

## Source maps and stack traces

1. `--compile --sourcemap` embeds a compressed map: stack traces point to
   the original `.ts` lines.
2. **It also writes `<outfile>.map` next to the binary, with the full
   source inside.** Do not ship that file when the source must stay
   private.
3. `--minify` renames functions; add `--keep-names` for readable frames.

## Errors and fixes

| Symptom | Cause | Fix |
| --- | --- | --- |
| `bun compile` runs a script instead | `compile` script in `package.json` | `--no-script` |
| `bun compile can't cross-compile` | AOT builds for the host only | `bun build --compile --target=...` |
| `Could not find the entry point "/$bunfs/root/w.ts"` | Worker not built in | Add it as an entry point |
| `NODE_ENV` at run time has no effect | Fixed at build time | `--development`, or another variable |
| Binary behaves differently in another folder | `.env` or `bunfig.toml` read from the working directory | `--no-compile-autoload-dotenv --no-compile-autoload-bunfig` |
| `Top-level await is currently not supported with the "cjs" output format` | Bytecode defaults to CJS | `--format=esm` |
| `exec ...: no such file or directory` in a container | glibc binary on a scratch or musl base | `-musl` target (with `libstdc++` in the image) or a glibc base image |
| `--windows-title is only available when compiling on Windows` | Cross-compiling | Build on Windows or drop the flag |
| Build downloads 80 MB every CI run | Target runtime not cached | Cache `~/.bun/install/cache` |
