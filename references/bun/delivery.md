# Delivery: new projects, containers, CI, versions

Read this when starting a Bun project, packaging it into a container,
writing its CI pipeline, running it under systemd, or installing, pinning
or upgrading Bun. Facts checked on Bun 1.5.0, the `oven/bun` 1.5.0 images
and `oven-sh/setup-bun` v2.2.0 (the newest release on 2026-12-21).

## Contents

- Starting a project
- Templates from elsewhere
- Scripts in `package.json`
- Monorepos
- Containers
- CI
- systemd
- Installing, pinning and upgrading Bun
- Errors and fixes

## Starting a project

1. `bun init -y` writes `package.json`, `tsconfig.json`, `index.ts`,
   `.gitignore`, `README.md` and installs. `bun init --react` adds a React
   front end with a `Bun.serve` server, `bunfig.toml` and declarations
   for CSS and SVG imports. `-m` writes only `package.json` and
   `tsconfig.json`.
2. **Fix what `bun init` leaves**:
   1. `"@types/bun": "latest"`: pin it to the Bun version (`^1.5.0`).
   2. The React template names the package `bun-react-template`
      whatever the folder is called.
   3. It writes an agent rules file (`CLAUDE.md`, or Cursor rules) when it
      detects an agent. Set `BUN_AGENT_RULE_DISABLED=1` when the project
      does not want one.
   4. In a folder with a `package.json` it adds `"type": "module"`, which
      changes how `.js` files load in a CommonJS project.
3. Use plain `bun init --react`; the other `--react=` variants add a CSS
   framework the project did not choose.
4. Then replace the generated tsconfig with the application configuration
   of the topic `typescript`, copy `templates/bun/bunfig.toml`, and run
   `scripts/bun/audit-project.ts`.

## Templates from elsewhere

`bun create <name>` runs the npm package `create-<name>`;
`bun create <user>/<repo>` copies a GitHub repository; a local template
comes from `~/.bun-create/<name>` or `./.bun-create/<name>`. Templates run
code ([supply-chain.md](supply-chain.md)): for one you have not read use
`--ignore-scripts --no-git`. Existing files are not overwritten without
`--force`.

## Scripts in `package.json`

```json
{
  "scripts": {
    "dev": "bun --watch src/server.ts",
    "start": "NODE_ENV=production bun src/server.ts",
    "build": "bun build --target=bun --production --public-path=/ --env='PUBLIC_*' ./src/server.ts --outdir dist",
    "typecheck": "bun check",
    "test": "bun test --timeout=10000"
  }
}
```

1. Name the type check script `typecheck`, and no script `check`, `lint`
   or `fmt`: `bun check`, `bun lint` and `bun fmt` run such a script in
   place of the built-in ([runtime.md](runtime.md)). Everything that type
   checks runs `bun run typecheck`
   ([../typescript/compiler-config.md](../typescript/compiler-config.md),
   "The type check command").
2. Put Bun flags before the file name ([runtime.md](runtime.md)).
3. Lint and format scripts come from the topic `lint-format`, the gate
   scripts `verify:fast`, `verify` and `verify:full` from
   [../quality-gates/pipeline.md](../quality-gates/pipeline.md). For a Bun
   service `verify` runs the tests as `bun run test --coverage`, because
   the `coverageThreshold` of `bunfig.toml` is checked only with coverage
   on, and `verify:full` is `bun run verify && bun run build`.

## Monorepos

1. Workspaces, catalogs and the isolated linker are in
   [packages.md](packages.md). Pin the linker in `bunfig.toml`.
2. Run commands per package with `bun --filter '<pattern>' <script>`; it
   respects dependency order.
3. A workspace package can expose its TypeScript source through a `bun`
   export condition listed first, so other packages need no build step
   during development ([types-and-modules.md](types-and-modules.md)).
4. **Run tools from the folder whose `node_modules` they need**: under the
   isolated linker the root cannot import a package declared only in a
   workspace, and `bunx` at the root downloads its own copy.
5. **The container install layer needs every workspace `package.json`**,
   or a frozen install skips the missing workspaces.

## Containers

Images: `oven/bun:<version>` (Debian), `-slim`, `-alpine` (musl),
`-distroless`, for amd64 and arm64. 1.5.0 tags exist for all of them.

1. **Pin the full version** (`oven/bun:1.5.0-slim`), not `latest` or `1`.
   The image is the Bun version in production.
2. **Add `USER bun`.** The images run as root by default; a `bun` user
   (uid 1000) exists in the Debian, slim and Alpine images.
3. **Stop cleanly**: without an init process and a SIGTERM handler,
   `docker stop` waits 10 seconds and kills the server (exit 137). With
   `docker run --init` (or `init: true` in Compose) and a handler that
   calls `server.stop()` with a deadline below those 10 seconds, it drains
   and exits 0 ([http-server.md](http-server.md), "Shutdown").
4. Install with the lockfile: copy `package.json`, `bun.lock` (and every
   workspace manifest, `bunfig.toml`, `.npmrc`) first, then `bun ci`, then
   the sources, so the install layer is cached.
5. In the images `node` is a link to Bun and `node -v` fails. Tools that
   probe Node need real Node installed.
6. A server built with `bun build` (see [fullstack.md](fullstack.md)) needs
   only the `dist` folder in the final image; set `WORKDIR` to it.
7. Exclude `node_modules`, `.git`, `.env` and build output with
   `.dockerignore`. Its patterns match from the context root only: write
   `**/.env` and `**/node_modules`, or those of nested packages get in.

`templates/bun/Dockerfile` and `templates/bun/dockerignore` hold these
rules.

## CI

1. Use `oven-sh/setup-bun` (v2.2.0) with `bun-version: 1.5.0` or
   `bun-version-file: .bun-version`. Without either it reads
   `packageManager`, then `engines.bun`, else installs `latest`.
2. **Bun itself ignores `packageManager`, `engines.bun` and
   `.bun-version`**; only the action and some hosts read them. Keep one
   version file and make the action read it.
3. The action caches the Bun binary only. Cache
   `~/.bun/install/cache` with `actions/cache` keyed on `bun.lock`.
4. Steps: `bun ci` (another command with pnpm: [pnpm.md](pnpm.md)), then `bun run verify:full` and nothing else, so CI
   runs what a developer runs. `bun check` and `bun test` write GitHub
   annotations by themselves.
5. `bun audit --audit-level=high` runs in its own job, on every change and
   every day: its result depends on the advisory database, not on the
   change, so it stays out of the gate script.
6. Pin every action to a full commit hash with its release in a comment
   ([../quality-gates/pipeline.md](../quality-gates/pipeline.md)).
7. Cross-compiled executables download a runtime per target: cache
   `~/.bun/install/cache` for those jobs too.

`templates/bun/ci.yml` is a GitHub Actions workflow with these steps.

## systemd

1. `ExecStart` needs the absolute path of `bun` (`/home/<user>/.bun/bin/bun`
   or `/usr/local/bin/bun`): units do not read the shell profile where the
   installer added `PATH`.
2. Set `WorkingDirectory` to the folder whose `.env` and built manifest
   the server needs.
3. For ports below 1024 use `AmbientCapabilities=CAP_NET_BIND_SERVICE`.
   A capability set on the binary with `setcap` is lost at `bun upgrade`.
4. `Restart=always` and a SIGTERM handler for clean restarts.

## Installing, pinning and upgrading Bun

1. Install: `curl -fsSL https://bun.com/install | bash` (needs `unzip`),
   or a package manager. The binary goes to `~/.bun/bin`.
2. **Exact version**: `curl -fsSL https://bun.com/install | bash -s
   "bun-v1.5.0"`. The tag needs the `bun-v` prefix; `bash -s "1.5.0"`
   fails with a 404.
3. **`bun upgrade` takes no version**: it moves to the latest stable
   (`--canary` and `--stable` switch channels). To go to a specific
   version, run the installer with that tag. A Homebrew or Scoop install
   upgrades through that tool.
4. `bunx bun@1.4.5 test` runs another version once, for example to
   reproduce a CI failure, without installing it.
5. Check with `bun --version` and `bun --revision`; in code
   `Bun.version`.
6. **Upgrade on purpose**: read the release notes, update the version file,
   the image tag, `@types/bun`, then run the whole pipeline. 1.5 alone
   changed the default mode of `Bun.serve` and the error codes of failed
   connections.
7. Linux x64 builds need SSE4.2 and glibc 2.17 or newer; musl builds exist
   for Alpine.

## Errors and fixes

| Symptom | Cause | Fix |
| --- | --- | --- |
| CI uses another Bun than the developers | No version pinned for the action | `bun-version-file: .bun-version` |
| `docker stop` takes 10 s, exit 137 | No init and no SIGTERM handler | `--init` and a handler |
| Container runs as root | Default user of the image | `USER bun` |
| A workspace is missing in the image | Manifest not copied before install | Copy all `package.json` files |
| `bun: command not found` in a unit | Unit does not read the profile | Absolute path in `ExecStart` |
| Port below 1024 denied after an upgrade | `setcap` lost | `AmbientCapabilities` |
| `Failed to download bun` from the installer | Version without `bun-v` | `bash -s "bun-v1.5.0"` |
| `Error: Bun's postinstall script was not run` | npm install of `bun` with scripts off | Allow its script or use the installer |
| `GLIBC_... not found` | Old glibc | A base image or system with glibc 2.17 or newer; the musl build runs only on a musl system |
| Type check changes without code changes | `@types/bun` is `latest` | Pin it |
