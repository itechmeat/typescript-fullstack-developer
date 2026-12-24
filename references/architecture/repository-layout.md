# Repository layout: packages and folders

Read this when a repository starts, when a package is proposed, or when code
is shared between the front end and the API. Checked with Bun 1.5.0 and
TypeScript 7.1.2.

## Contents

- One package or a workspace
- The default layout
- What the root holds
- An app package
- A shared package
- A package exports its source
- Allowed edges between packages
- When a folder becomes a package
- Traps that were checked
- Mistakes

## One package or a workspace

- **No front end, or a front end with no server of its own:** one package.
  A workspace with one member is ceremony.
- **A front end and an API:** a workspace from the first day. The two have
  different global types (the browser, Bun), different tests and different
  dependencies. In one package each of them can import what does not exist
  at its run time, and the compiler agrees.

One repository for both. The contract then changes in the same commit as its
two sides. A second repository is for a second team that releases alone.

## The default layout

`bun scripts/architecture/scaffold.ts --out <folder>` creates it:

```
architecture.json        the allowed edges
package.json             the catalog, the scripts of the gate
tsconfig.json            references to every package
apps/
  api/                   deployed: Bun and Hono
    layers.json
    src/features/<slice>/{domain,application,adapters,test}/
    src/platform/        configuration, errors, time budget
    src/{app,compose,main}.ts
  web/                   deployed: React and Vite
    layers.json
    src/features/<slice>/
    src/shared/          what several slices use and no slice owns
    src/{App,main}.tsx
packages/
  contract/              paths, schemas, error codes
docs/
  architecture.md
  decisions/
scripts/structure/       the checks
```

## What the root holds

Tools and decisions that hold for every package: the linter, the formatter,
the compiler, the catalog, `architecture.json`, the gate. No source and no
dependency of a package: with the isolated linker a package that forgot to
declare a dependency fails, which is wanted.

A version that two packages use is in the catalog, once. The mechanics are in
[../bun/packages.md](../bun/packages.md).

## An app package

- It is started or served on its own, and nobody imports it. What another
  package needs from an app is not the app's: move it to a shared package.
- One per deployable. A worker that shares the code of the API is a second
  entry point of the same package, not a second app.
- It is the only place that wires things ([composition.md](composition.md)).

## A shared package

A package is shared when two packages import it today. It must be able to
finish this sentence without "and": "It holds ...".

| May hold | May not hold |
| --- | --- |
| The contract of the API | Rules of one slice: a client would ship them |
| UI components with no knowledge of the domain | A component that loads data |
| A client of an outside system that two apps use | Reading of the environment: the app passes values |
| Pure functions on one named subject (money, dates) | `utils`, `common`, `helpers`, `shared` |

A package named `utils` has no reason to refuse anything, so it gets
everything, and every package depends on it. Name the subject.

Close the list of its dependencies with `external` in `architecture.json`.
The contract allows `zod` only; the first `import` of a server library there
would travel into the browser.

## A package exports its source

```json
{
  "name": "@app/contract",
  "private": true,
  "type": "module",
  "exports": { ".": "./src/index.ts" }
}
```

Bun, Vite and Vitest read the TypeScript of a workspace package as it is
(checked with the versions above, Vite 8.4.6 and Vitest 5.1.2). So there is
no build step, no watch process per package and no stale `dist` that hides a
change. Build a package only when it is published to a registry.

`exports` is the door. A path that it does not name cannot be imported, and
`workspace-check` reports the attempt as `deep-import`.

## Allowed edges between packages

```json
{
  "packages": {
    "@app/api": { "path": "apps/api", "kind": "app", "uses": ["@app/contract"] },
    "@app/web": { "path": "apps/web", "kind": "app", "uses": ["@app/contract"] },
    "@app/contract": { "path": "packages/contract", "kind": "shared", "uses": [], "external": ["zod"] }
  }
}
```

1. Arrows go from apps to shared packages, and between shared packages
   without a ring.
2. A new package is refused until a person gives it a kind and its edges.
3. An edge that is no longer used is a finding too, so the file stays the
   picture of the system.

## When a folder becomes a package

A folder in an app is the default. Make it a package when one of these is
true:

1. a second package needs it;
2. it must not see something the app can see, and `types` or `external` shall
   enforce that;
3. it is released on its own.

"It is a clean unit" is not on the list. A door and the layer check give that
without a manifest, a tsconfig and an entry in three files.

## Traps that were checked

1. **The type of the server in the front end.** With
   `import type { AppType } from "../../api/src/app.ts"` the type check of the
   front end reads the source of the server, and fails on `Bun` and
   `bun:sqlite`, because its program has no Bun types. A type-only import is
   an edge like any other.
2. **A root that checks nothing.** In a root with `"files": []` and references
   the command `tsc --noEmit` exits 0 with a type error in a package.
   `bun check` follows the references. A package that no chain of references reaches is
   skipped in silence: `workspace-check` reports it as `not-type-checked`.
3. **A package without a `test` script.** `bun run --filter '*' test` runs the
   packages that have the script and says nothing about the others. Reported
   as `no-test-script`.
4. **`minimumReleaseAge` and a version of today.** The workspace refuses
   releases younger than three days. An install that fails with "blocked by
   minimum-release-age" is the setting at work: take the version before, or
   wait. Do not remove the setting.

## Mistakes

| Mistake | What happens | Instead |
| --- | --- | --- |
| A package per layer (`domain`, `data`, `ui`) | Every feature changes every package | Slices inside an app |
| `../../packages/contract/src/x.ts` | The door and the manifest are bypassed | Import the package name |
| A shared `types` package | Types of every context in one place, changed by all | Types live with their owner; what crosses the wire is the contract |
| A shared "config package" for the linter or the compiler in one repository | A package that hides three files | One file at the root |
