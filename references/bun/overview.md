# Bun: overview and workflow

Read this file first for any work that runs, installs, tests, bundles or
serves code with Bun. It gives the rules that always hold and says which
other file of the folder a task needs.

Every fact in this folder was checked against Bun 1.5.0 (the newest
release on 2026-12-23) with `@types/bun` 1.5.0 and TypeScript 7.1.2. A fact
that changed in 1.5 says so. When the project pins an older Bun, check a
fact before relying on it: `bun --version`, then `bun <command> --help`.

## Contents

- Which file to read
- Rules that always apply
- Tools of this topic
- Limits to state honestly

## Which file to read

| Read | When |
| --- | --- |
| [runtime.md](runtime.md) | Running files and scripts, flags, watch and hot modes, auto-install, debugging |
| [environment.md](environment.md) | `.env` files, `bunfig.toml`, the variables Bun itself reads |
| [types-and-modules.md](types-and-modules.md) | `bun check`, tsconfig and `@types/bun` for Bun, what the transpiler does, module resolution, import attributes |
| [node-compat.md](node-compat.md) | Node.js modules and their gaps, Web APIs, migrating from Node, npm or Jest |
| [packages.md](packages.md) | install, add, update, the lockfile, CI installs, linkers, workspaces, catalogs, overrides, patch, link |
| [pnpm.md](pnpm.md) | The project has a `pnpm-lock.yaml` or names pnpm: which commands change, its settings, CI |
| [registries-and-publishing.md](registries-and-publishing.md) | publish, private registries, `.npmrc`, the package cache |
| [supply-chain.md](supply-chain.md) | Lifecycle scripts and trust, minimum release age, security scanner, `bun audit`, `bunx` and template risks |
| [testing.md](testing.md) | `bun test`: discovery, configuration, isolation, parallel runs, retries, timeouts |
| [testing-in-ci.md](testing-in-ci.md) | `bun test` under `CI`, coverage, reporters, exit codes |
| [test-doubles.md](test-doubles.md) | Mocks, spies, module mocks, fake timers and dates, snapshots, DOM tests |
| [bundler.md](bundler.md) | `bun build` and `Bun.build`, targets, formats, defines and env inlining, loaders, CSS, macros, plugins |
| [executables.md](executables.md) | `bun build --compile`, `bun compile`, cross-compiling, embedded files, bytecode, config autoloading |
| [http-server.md](http-server.md) | `Bun.serve`, routes, errors, shutdown, TLS |
| [http-responses.md](http-responses.md) | Streaming, Server-Sent Events, files, cookies, CSRF tokens in `Bun.serve` |
| [websockets-and-fetch.md](websockets-and-fetch.md) | WebSocket server and client, `fetch` extensions, DNS, TCP and UDP sockets |
| [files-and-processes.md](files-and-processes.md) | `Bun.file`, `Bun.write`, the shell `Bun.$`, `Bun.spawn`, command-line arguments, signals |
| [data-and-storage.md](data-and-storage.md) | `bun:sqlite`, `Bun.SQL` for Postgres, MySQL and SQLite, Redis, S3 |
| [utilities.md](utilities.md) | Which built-in replaces which package, passwords, hashing, glob, semver, YAML and other formats, Markdown, workers, cron, archives, images |
| [fullstack.md](fullstack.md) | Front end and API in one process: HTML imports, hot reload, front-end env vars, production build |
| [delivery.md](delivery.md) | `bun init`, `bun create`, containers, CI, systemd, pinning and upgrading Bun, monorepo delivery |
| [workflow.md](workflow.md) | A whole feature or review, step by step; the meaning of a word |

## Rules that always apply

1. **Bun runs TypeScript, it never type checks it.** A file with a type
   error runs and exits 0. The `typecheck` script holds `bun check`, and
   the build and the gate run `bun run typecheck`
   ([../typescript/compiler-config.md](../typescript/compiler-config.md),
   "The type check command"). Without it a type error reaches production
   unnoticed. See [types-and-modules.md](types-and-modules.md).
2. **Prefer the built-in over a package.** Bun ships a server, SQLite,
   Postgres, Redis, S3, password hashing, a shell, globbing, YAML and more.
   A package for the same job adds a dependency, a native build step and a
   second behaviour to learn. Keep the package only for a named gap or for
   code that must also run on Node. See [utilities.md](utilities.md) and
   `scripts/bun/builtin-scan.ts`.
3. **The lockfile is frozen everywhere except on a developer machine.**
   CI, Docker and fresh worktrees run `bun ci`, or `pnpm install --frozen-lockfile` where
   the project installs with pnpm ([pnpm.md](pnpm.md)). Bun does not freeze the
   lockfile when `CI` is set: a plain `bun install` in CI rewrites
   `bun.lock` and the build tests something nobody reviewed. See
   [packages.md](packages.md).
4. **Bun flags go before the file or script name.** `bun --watch run dev`
   watches; `bun run dev --watch` passes `--watch` to the script and does
   not watch. The same holds for `--bun`, `--hot`, `--check`, `--filter`.
5. **Production mode is the default of `Bun.serve` in 1.5.** `--hot`,
   `--watch` and `development: true` switch on development mode, which
   serves an error page with source code and absolute paths. Never start a
   deployed server with them. `NODE_ENV=development` does not switch the
   mode. See [http-server.md](http-server.md).
6. **`.env` files are read from the working directory only**, in the order
   `.env`, `.env.<NODE_ENV>`, `.env.local`, `.env.<NODE_ENV>.local`, and
   `.env.local` is skipped under `bun test`. Start Bun from the project
   root or pass `--env-file`. See [environment.md](environment.md).
7. **Pin the Bun version** in CI, in the container image and in the
   developer setup, and upgrade on purpose. Bun ignores `packageManager`
   and `engines.bun` itself; only CI actions and hosts read them. See
   [delivery.md](delivery.md).
8. **Dependency scripts do not run unless trusted.** Do not add a package
   to `trustedDependencies` to silence a message: read the script first.
   See [supply-chain.md](supply-chain.md).
9. **A test run must be the same locally and in CI.** `bun test` behaves
   differently when `CI` is set (`.only` fails the file, new snapshots fail
   the test). Commit snapshots and remove `.only` before pushing. See
   [testing-in-ci.md](testing-in-ci.md).
10. **A body that is no JSON is a 400.** A bare `await req.json()` answers
    500. See [http-server.md](http-server.md), "Errors and return values".
11. **Read a sharp edge before working around it.** Most surprises in Bun
    have a documented cause listed in the "Errors and fixes" table of the
    matching file. A workaround that hides the cause comes back later.

## Tools of this topic

Templates (copy, then edit the block marked `SUBJECT`). The code
templates are one working application: they pass `bun run typecheck`
(`bun check`) and `bun test` together in an empty project with
`@types/bun` and the application tsconfig of the topic `typescript`.

| Template | For |
| --- | --- |
| `templates/bun/bunfig.toml` | Install safety, test defaults, front-end env prefix |
| `templates/bun/env.ts`, `templates/bun/env.test.ts` | Environment variables read and checked once at startup |
| `templates/bun/errors.ts` | `HttpError` and the `error` handler of `Bun.serve` |
| `templates/bun/subject-routes.ts`, `templates/bun/subject-routes.test.ts` | A route module with validation, tested through a real server |
| `templates/bun/server.ts`, `templates/bun/index.html`, `templates/bun/frontend.ts` | The server: API and page in one process, graceful shutdown |
| `templates/bun/server.test.ts` | The entry run as a process: it serves, and on SIGTERM or SIGINT it drains and exits 0 |
| `templates/bun/test-preload.ts` | The test preload named in `bunfig.toml` |
| `templates/bun/build.ts` | The production build with `Bun.build` |
| `templates/bun/Dockerfile`, `templates/bun/dockerignore` | The container image; copy the second as `.dockerignore` |
| `templates/bun/ci.yml`, `templates/bun/bun-version` | The GitHub Actions workflow and the pinned version; copy the second as `.bun-version` |

Scripts (run with `bun <skill>/scripts/bun/<name>.ts`; each prints its
usage with `--help`; exit 2 means an input error):

| Script | Does | Exit codes |
| --- | --- | --- |
| `scripts/bun/audit-project.ts` | Lists every place where a project breaks a rule of this topic: lockfiles, scripts, Bun types, `bunfig.toml`, GitHub Actions, Dockerfiles, version pinning; its header names what it does not read | 0 no error, 1 errors (or any finding with `--strict`) |
| `scripts/bun/builtin-scan.ts` | Lists dependencies, and with `--imports` imported packages, that a Bun built-in replaces | 0 none, 1 found, 2 also for a project that another manager installs and in which nothing uses Bun, neither a script nor the global `Bun` (`--migrate` lists it all the same) |
| `scripts/bun/env-files.ts` | Shows which `.env` files load for a `NODE_ENV` and which file wins for each key, without printing values | 0 no warning, 1 warnings |

Asset: `assets/bun/builtin-replacements.json` is the package-to-built-in
list that `builtin-scan.ts` reads.

## Limits to state honestly

1. A fact here holds for Bun 1.5.0 on Linux. Windows and macOS behaviour
   is taken from the documentation where it is mentioned at all.
2. Database, Redis and S3 call shapes were type checked and their error
   paths run, but not run against real servers.
3. Several documentation pages disagree with the observed behaviour of
   1.5.0. Where they do, the files here follow the behaviour and say so.
   A later Bun release may change either side.
