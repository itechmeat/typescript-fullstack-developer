# Node.js compatibility and migration

Read this when code uses `node:` modules under Bun, when a package works
on Node and fails on Bun, or when a project moves from Node, npm or Jest to
Bun. Facts checked on Bun 1.5.0, which reports `process.versions.node` as
26.12.1.

## Contents

- How compatible Bun is
- Gaps that matter in 1.5
- Web APIs and globals
- Migrating a project from Node and npm
- Migrating tests from Jest
- What stays on Node
- Errors and fixes

## How compatible Bun is

1. Bun implements the Node.js API with Node 26 as the target and treats a
   package that works on Node and fails on Bun as a Bun bug. Most code runs
   unchanged.
2. **Behaviour differences are small but real.** `console` writes straight
   to the file descriptors, so replacing `process.stdout.write` does not
   capture `console.log`. `WebSocket.binaryType` defaults to
   `"nodebuffer"`. `http.Server` does not extend `net.Server`. Buffers are
   limited to 4 GiB.
3. **Prefer the Bun API in new code.** `node:fs`, `node:child_process` and
   `node:http` work, but `Bun.file`, `Bun.spawn` and `Bun.serve` are the
   documented fast paths, and their behaviour is described in this folder.
   Use the `node:` module where the code must also run on Node.

## Gaps that matter in 1.5

| Module or global | State | What to do |
| --- | --- | --- |
| `node:sea` | Not implemented | `bun build --compile` ([executables.md](executables.md)) |
| `localStorage`, `sessionStorage` | Undefined | A file, SQLite or Redis |
| `node:async_hooks` | `AsyncLocalStorage` works; `createHook` and ids are stubs | Use only `AsyncLocalStorage` |
| `node:module` | No `register` hooks, `registerHooks`, `stripTypeScriptTypes` | `Bun.plugin()` in a preload |
| `node:crypto` | No ed448, x448, DSA, RSA-PSS keys, secp256k1, CCM, OCB, XTS, chacha20-poly1305 | Web Crypto or a pure JS package |
| `node:cluster` | HTTP load balancing only on Linux | `reusePort: true` on Linux |
| `node:worker_threads` | `resourceLimits` ignored | Limit work another way |
| `node:child_process` | Cannot pipe a child's stdout as another child's stdio | `Bun.spawn` with a stream |
| `node:perf_hooks` | Event loop utilization reads zeros | Do not build metrics on it |
| `node:v8` | Heap snapshots work, serialization uses another format | Do not share serialized data with Node |
| `node:test` | Only inside `bun test` | Write tests with `bun:test` |
| Native addons | Node-API works; libuv only partly | Test the addon on Bun before adopting it |
| `bun:ffi`, `cc()` | Experimental, known bugs | Not in production; write a Node-API module |

## Web APIs and globals

Available without imports: `fetch`, `Request`, `Response`, `Headers`,
`URL`, `URLPattern`, `AbortController`, `AbortSignal.timeout`, streams,
`Blob`, `File`, `FormData`, `WebSocket` (client), `TextEncoder`,
`TextDecoder`, `crypto` and `crypto.subtle`, `CompressionStream`,
`structuredClone`, `BroadcastChannel`, `MessageChannel`, `Worker`,
`performance`, `Uint8Array.prototype.toBase64` and `Uint8Array.fromBase64`,
plus the Node globals `Buffer`, `process`, `require`, `__dirname`,
`__filename`. There is no DOM: `document` and `window` exist only in tests
with a DOM environment ([test-doubles.md](test-doubles.md)).

`console` is also an async iterable over the lines of stdin:
`for await (const line of console)`.

## Migrating a project from Node and npm

1. **Install once with Bun.** `bun install` reads `package-lock.json`,
   `yarn.lock` or `pnpm-lock.yaml`, keeps the resolved versions and writes
   `bun.lock`. It does not delete the old lockfile: delete it yourself, or
   the two drift apart. A migrated npm or yarn project keeps the hoisted
   layout; a migrated pnpm workspace gets the isolated one (a single
   package stays hoisted) and its `pnpm-workspace.yaml` settings move into
   `package.json`.
2. **Commands**: `npm run x` becomes `bun run x`, `npx pkg` becomes
   `bunx pkg`, `node file.js` becomes `bun file.js`, `npm i -D` becomes
   `bun add -d`, `npm rm` becomes `bun remove`.
3. **Remove what Bun does itself**: `ts-node`, `tsx` (Bun runs TypeScript),
   `dotenv` (Bun loads `.env`), `node-fetch` (global `fetch`). Run
   `scripts/bun/builtin-scan.ts --migrate` for the full list of replaceable
   packages. Without the flag it refuses a project that does not use Bun yet.
4. **Type checking moves to the `typecheck` script, which holds
   `bun check`.** Nothing type checks at run time any more, so
   `bun run typecheck` must be a step of the build and the gate.
5. **Scripts that call `node` still use Node.** Change them to `bun`, or
   run them with `bun --bun run <script>`.
6. **Check the module type.** `bun init` in an existing project adds
   `"type": "module"` to `package.json`, which changes how `.js` files load
   in a CommonJS project.
7. Pin the Bun version in CI and the image before the first merge
   ([delivery.md](delivery.md)).

## Migrating tests from Jest

1. `describe`, `test`, `expect` and `jest.fn` work as globals; imports from
   `@jest/globals` and `vitest` map to `bun:test` without the packages
   installed.
2. Jest's configuration file is not read. Map the settings to
   `bunfig.toml` `[test]`:

| Jest | Bun |
| --- | --- |
| `setupFiles`, `setupFilesAfterEnv` | `preload` |
| `testPathIgnorePatterns` | `pathIgnorePatterns` |
| `rootDir` | `root` |
| `testEnvironment: "jsdom"` | `environment = "jsdom"` and `bun add -d jsdom` |
| `coverageDirectory`, `coverageReporters` | `coverageDir`, `coverageReporter` |
| `coverageThreshold` (percent) | `coverageThreshold` as a fraction, `0.8` |
| `testTimeout`, `bail`, `collectCoverage` | `--timeout`, `--bail`, `--coverage` on the command line |
| `globalSetup`, `transform`, custom environments | No equivalent; use a preload and plugins |

3. Rename files in `__tests__/` folders that lack a `.test.` or `.spec.`
   part: Bun does not discover them.
4. `jest.retryTimes`, `jest.isolateModules`, `jest.replaceProperty` and
   `jest.getSeed` do not exist in 1.5. Use `--retry` or `{ retry }`,
   `--isolate`, and `spyOn`.
5. Read [testing.md](testing.md) and [test-doubles.md](test-doubles.md)
   for the differences in mocks, snapshots and timers.

## What stays on Node

1. Libraries published for both runtimes: keep `node:` APIs and avoid the
   `Bun` global, or provide a `bun` export condition with a Bun build.
2. Tools that run `node -v` inside the official Bun images: `node` there is
   a link to Bun and `node -v` fails with `Invalid Argument '-v'`. Install
   real Node in that image.
3. Anything that needs a gap from the table above.

## Errors and fixes

| Symptom | Cause | Fix |
| --- | --- | --- |
| `No such built-in module: node:sea` | Not implemented | `bun build --compile` |
| `localStorage is not defined` | Not implemented outside a DOM test | Another store |
| Captured stdout misses `console.log` output | `console` writes to the file descriptor | Capture with a child process or a logger |
| Script output shows Node behaviour | Script calls `node` | `bun --bun run <script>` or change the script |
| Two lockfiles in the repository | Old lockfile kept after migration | Delete it, commit `bun.lock` |
| `node -v` fails in the container | `node` is a link to Bun | Install Node in the image for that tool |
| Tests in `__tests__/` are not found | File names lack `.test.` or `.spec.` | Rename them |
