# Modules, imports and exports

Read this when adding a file, an import or an export, when deciding what a
package exposes, or when an import cycle or a layering question comes up.

## Contents

- Imports
- Exports
- The entry of a module folder
- Layers
- Cycles
- Side effects and the outside world
- Packages
- JSON, assets and dynamic imports

## Imports

- ES modules only: `import` and `export`. No `require`, no
  `module.exports`, no `import x = require()`.
- Import a type with `import type`, or with the `type` modifier inside a
  mixed import. `verbatimModuleSyntax` enforces it: what the file says is
  what is emitted, so a tool can compile one file without knowing the
  others.

  ```ts
  import { parseUser } from "./user.ts";
  import type { User } from "./user.ts";
  import { loadConfig, type Config } from "./config.ts";
  ```

- An import with only type-modified names (`import { type A } from "./a.ts"`)
  still loads `./a.ts` at run time under `verbatimModuleSyntax`. When
  nothing but types is needed, write `import type { A }`.
- Relative imports carry the real extension of the source file, `.ts` or
  `.tsx`. See the table in [compiler-config.md](compiler-config.md).
- Import from the file that defines the thing, or from the entry of
  another module folder. Never from a file inside another package or
  another module folder that its entry does not expose.
- Namespace imports (`import * as path from "node:path"`) are fine for
  modules designed as a namespace. Built-in Node modules are imported with
  the `node:` prefix.
- No import is added for something that is not used, and no import is left
  behind after an edit.

## Exports

- Named exports. A default export has no name of its own: every importer
  picks one, renames go unnoticed, and re-exporting it is awkward. Use a
  default export only where a tool requires one (a framework page, a
  configuration file).
- Export a name only when another module imports it. An export is a
  contract; an export that nobody uses still has to be kept working.
- A test is not a reason to export. When a private function needs its own
  tests, it is a module of its own with a real interface, or it is tested
  through the public function.
- No `export *`. It hides what a module exposes and lets a new name of the
  inner file leak out unreviewed. Re-export by name.
- Export types that appear in exported signatures. A caller must be able
  to name the type of a parameter it has to build.

## The entry of a module folder

A folder that forms a module has one door, `index.ts`, with explicit named
re-exports. Files outside the folder import from the door; files inside
import each other directly and never through their own door, which would
create a cycle.

Do not add a door to every folder. A folder of loosely related files
(`utils/`) with an `index.ts` that re-exports everything makes each import
load all of them and gives bundlers a harder job. A door is for a module
with an inside worth hiding.

After moving a file, update its importers. Do not leave a re-export at the
old path "for compatibility" inside one repository: the bridge never gets
removed. The exception is a path that other packages or other teams
import: there, one re-export line with a removal date is the honest form.

## Layers

Most codebases have a direction: domain logic at the bottom, application
services above it, adapters for the network, the database and the
interface at the top. Whatever the layers of the project are called:

- An import points sideways or down, never up. This holds for type-only
  imports too. A type import from an upper layer costs nothing at run time
  and still couples the lower layer to the upper one.
- When a lower layer needs something from above, the lower layer declares
  an interface for what it needs, and the upper layer passes an
  implementation in. Do not reach for a global registry or a service
  locator.
- A type shared by two layers lives in the lower one.
- Domain code does not read process globals, the environment, the clock,
  the file system or the network. The composition root reads them and
  passes values or small interfaces down.

When the project has a declared list of layers or a tool that checks it,
follow it and run it. When it has neither, state the direction you assumed
in the report.

## Cycles

Two modules that import each other work until one of them uses the other
during its own loading. Then the load throws `Cannot access 'x' before
initialization`; in bundled output the value can be undefined without an error. Type-only cycles do not fail at run time, and the compiler does not
report them, but they are still a sign that two modules are one module or
that a shared part wants to be a third.

Break a cycle by moving the shared types and constants into a leaf module
that imports nothing from the project, or by inverting one edge with an
interface as described above.

## Side effects and the outside world

- Importing a module does nothing but define things. No network call, no
  file read, no timer, no listener at the top level of a module. Work
  starts when a function is called.
- The exceptions are entry points (the file a runtime starts) and
  explicit setup modules, which are imported for their effect and named so
  (`import "./instrument.ts"`).
- Time, randomness, the environment and I/O enter a function as
  parameters or as a small injected interface. The function is then
  deterministic and can be checked with generated inputs.
- A module-level mutable variable is shared by every importer and every
  test in the process. Keep state in objects that the caller creates.

## Packages

- `package.json` has `"type": "module"`.
- A package exposes itself through the `exports` field: an explicit list
  of entry points, each with its types. What is not listed cannot be
  imported from outside, which is the point.
- Each exported entry is a contract: names, types, option keys, error
  codes, the format of what it writes. Adding to it is a decision,
  changing it is a breaking change. New fields of an existing shape are
  optional.
- The `imports` field (`"#db/*": "./src/db/*"`) gives a package private
  aliases that the runtime, the bundler and the compiler all understand. In a
  package that emits JavaScript, map to the output and import the emitted name:
  `"#db/*": "./dist/db/*"` with `#db/client.js`. The compiler maps it back to
  the source; an alias to `src` with `.ts` is not rewritten on emit (TS2877).
- A published library is built with `templates/typescript/tsconfig.lib.json`:
  explicit types on every export, declarations and source maps next to the
  JavaScript, tests excluded.

## JSON, assets and dynamic imports

- Import JSON with the attribute the runtime expects:
  `import data from "./data.json" with { type: "json" }`. The imported
  value has the type of the file at build time; data whose shape matters
  is still parsed by a schema when the file can change without a build.
- `await import("./heavy.ts")` loads a module on demand. It returns a
  promise that can reject: handle the rejection like any other.
- A dynamic import with a computed path cannot be checked or bundled
  reliably. Keep the set of possible paths closed, as a table of
  functions that each contain a literal import.
