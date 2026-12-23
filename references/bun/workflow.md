# Bun: the order of the work and the vocabulary

The rules are in [overview.md](overview.md). This file is for a whole feature or
review of the topic, and for a word that is not clear. A small change does not need it.

## When this topic applies

1. The project has `bun.lock`, `bunfig.toml`, `@types/bun`, or scripts
   that call `bun`.
2. The task runs TypeScript directly, installs packages, writes or runs
   tests with `bun test`, bundles, compiles an executable, or writes a
   server with `Bun.serve`.
3. The task migrates a project from Node.js, npm or Jest to Bun.

The language itself (typing, compiler options, modules, errors, async) is
the topic `typescript`. Frameworks and schema libraries are later topics.
This folder covers Bun's own behaviour only.

## The workflow

Copy this list into the working notes for a task in a Bun project.

```
- [ ] 1. Check the Bun version: bun --version (and the pinned one in CI and the image)
- [ ] 2. Run scripts/bun/audit-project.ts on the project and read every finding
- [ ] 3. Install with the lockfile as it is: bun install (bun ci in CI)
- [ ] 4. Before adding a package, check for a built-in: scripts/bun/builtin-scan.ts
- [ ] 5. Write the code and its tests; start from templates/bun/ where one fits
- [ ] 6. Type check: bun run typecheck (the script holds bun check)
- [ ] 7. Test: bun run test (and once with CI=true before pushing)
- [ ] 8. Build what ships the way production builds it, and run it once
- [ ] 9. Report the Bun version, the commands run and their results
```

`bun run test` runs the script of the package, whatever runner it names. A bare
`bun test` is always the runner of Bun, and in a package on Vitest it runs the wrong
one. Which runner a package has is decided in
[../vitest/overview.md](../vitest/overview.md).

Step 7 with `CI=true` is the cheapest way to see what CI will see: a
forgotten snapshot or `.only` fails there and passes locally.

## Vocabulary

Use these words with these meanings only.

- **File**: a source file Bun runs directly (`bun ./src/app.ts`).
- **Script**: an entry of `scripts` in `package.json`, run with
  `bun run <name>`.
- **Built-in**: an API that ships inside Bun (`Bun.serve`, `bun:sqlite`,
  `Bun.$`), as opposed to a package from the registry.
- **Frozen install**: `bun ci` or `bun install --frozen-lockfile`; fails
  when `package.json` and `bun.lock` disagree.
- **Linker**: how `node_modules` is laid out. **Hoisted** is one flat
  folder; **isolated** gives each package only its declared dependencies.
- **Trusted dependency**: a package whose lifecycle scripts Bun runs.
- **Preload**: a module Bun runs before the entry or before the tests
  (`--preload`, `preload` in `bunfig.toml`).
- **Isolation**: in `bun test`, a fresh global object and module registry
  per test file (`--isolate`, implied by `--parallel`).
- **Development mode** and **production mode**: the two modes of
  `Bun.serve` (error page, hot module reloading, minified HTML imports).
- **HTML import**: `import page from "./index.html"` used as a route;
  Bun bundles the scripts and styles it references.
- **Executable**: a single file made by `bun build --compile` that holds
  the program and the Bun runtime.
- **Runtime plugin** and **bundler plugin**: a plugin registered with
  `Bun.plugin()` in a preload (affects `bun run` and `bun test`) versus one
  passed to `Bun.build({ plugins })` (affects bundling only).
