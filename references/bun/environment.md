# Environment variables and `bunfig.toml`

Read this when loading environment variables or writing `bunfig.toml`. Facts
checked on Bun 1.5.0.

## Environment variables and `.env` files

Bun reads these files from the **current working directory**, each later
one winning over the earlier:

| `NODE_ENV` | Files, in increasing precedence |
| --- | --- |
| unset or any other value | `.env`, `.env.development`, `.env.local`, `.env.development.local` |
| `production` | `.env`, `.env.production`, `.env.local`, `.env.production.local` |
| `test` (set by `bun test`) | `.env`, `.env.test`, `.env.test.local` (no `.env.local`) |

1. **Variables from the shell beat every file.** A value set in CI or the
   container wins over `.env`.
2. **Start from the project root.** Running from a sub-folder loads no
   `.env` at all. `--env-file=<path>` (repeatable, later wins) loads exactly
   the named files instead of the automatic set and works from anywhere.
   The flag, like `--no-env-file`, does not reach a `bun` child of a
   package script, which loads the automatic set for every key not yet set:
   put the flag on the `bun` command inside the script.
3. **`bun run <script>` does not pass the loaded values to the script's
   shell.** A non-Bun command in a script does not see them; a `bun` child
   loads them again by itself. Pass `bun --env-file=.env run <script>` when
   a non-Bun command needs them.
4. **`--no-env-file`** or `env = false` in `bunfig.toml` turns automatic
   loading off; an explicit `--env-file` still loads.
5. **Expansion**: `$VAR` and `${VAR}` expand from earlier lines and the
   real environment; an unknown name becomes empty. Single quotes do not
   stop expansion. Escape a literal dollar as `\$`.
6. `Bun.env`, `process.env` and `import.meta.env` are the same object. The
   `dotenv` package is not needed.
7. Type the variables once: `declare module "bun" { interface Env {
   DATABASE_URL: string } }` types `process.env` and `Bun.env`. Parse and
   check them at startup: `templates/bun/env.ts`.
8. `scripts/bun/env-files.ts --node-env <value>` lists which files load in
   which order and which file wins for each key, without printing values.

## `bunfig.toml`

1. **Location**: `bunfig.toml` next to `package.json`. The runtime reads it
   only from the working directory, with no search upward: a run from a
   sub-folder ignores it. A global `~/.bunfig.toml` (or
   `$XDG_CONFIG_HOME/.bunfig.toml`) is read only by package-manager
   commands.
2. **Command-line flags beat `bunfig.toml`.**
3. **Unknown keys are ignored without a warning.** `[test] timeout`,
   `[test] isolate` and `[run] watch` do nothing. Check a key in the
   documentation of the installed version before relying on it;
   `scripts/bun/audit-project.ts` flags the known traps.
4. Top-level runtime keys: `preload`, `jsx`, `jsxImportSource`, `smol`,
   `logLevel`, `[define]`, `[loader]`, `telemetry`, `env`,
   `[console] depth`, `[serve] port`. Sections: `[run]` (`shell`, `bun`,
   `silent`, `noOrphans`), `[install]` (see [packages.md](packages.md)),
   `[test]` (see [testing.md](testing.md)), `[serve.static]` (see
   [fullstack.md](fullstack.md)), `[lint]` and `[fmt]`.

Start from `templates/bun/bunfig.toml`.

## Useful environment variables of Bun

| Variable | Effect |
| --- | --- |
| `BUN_CONFIG_VERBOSE_FETCH=curl` | Logs every `fetch` request as a curl command; `node:http` is not logged |
| `BUN_RUNTIME_TRANSPILER_CACHE_PATH=0` | Turns off the transpiler cache (read-only file systems, images) |
| `BUN_OPTIONS` | Flags prepended to every Bun process |
| `NODE_USE_SYSTEM_CA=1`, `SSL_CERT_FILE` | Trust the system or a given certificate store |
| `BUN_CONFIG_MAX_HTTP_REQUESTS` | Concurrent `fetch` limit, default 256 |
| `DO_NOT_TRACK=1` | Turns off telemetry |
| `TZ` | Time zone; `bun test` uses UTC when it is unset |
