# Boundaries between modules

Read this when deciding where code lives, when adding an import between
parts of a system, when setting up or reading a layer check, and when a
module has grown an inside that others depend on.

The rules for writing imports and exports are in
[../typescript/modules.md](../typescript/modules.md). The reasons for
drawing the borders where the domain draws them are in
[../methodology/domain-modeling.md](../methodology/domain-modeling.md).
This file is about the structure and its enforcement.

Setting up the check, reading its result and adopting it are in
[boundary-check.md](boundary-check.md).

## Contents

- Layers
- Ports and adapters
- The door of a module
- The public surface
- Cycles
- One writer, one account
- Mistakes

## Layers

A layer is a group of modules with a place in an order. The one rule: an
import goes to the same layer or to a lower one, never up.

A layout that fits most services and applications, from the lowest:

| Layer | Holds | May import |
| --- | --- | --- |
| Domain | Types, values, the operations and invariants of the business | Nothing of the project above it, no platform, no framework |
| Application | Use cases: load, decide through the domain, save | Domain |
| Adapters | The network, the database, the file system, the user interface, the entry point that wires everything | Application and domain |

The names are the project's to choose. What matters is that the order is
written down in one place that a program reads, and that every file
belongs to exactly one layer.

- **Type-only imports count.** A type imported from a higher layer costs
  nothing at run time and still makes the lower layer change when the
  upper one does. It is the most common way a layering quietly inverts.
- **"Free of the framework" means the import is absent**, not merely
  unused. The domain layer has no import of the web framework, the
  database client or the user interface library. A lint rule checks it, not
  the layer check ([boundary-check.md](boundary-check.md)).
- **The lowest layer is the foundation.** When it seems to need something
  from above, either that thing belongs in the foundation, or it belongs
  to the caller and should be passed in.
- **Layers are per system.** In a repository with several packages, the
  packages have an order among themselves as well, and no package imports
  the inside of another.

## Ports and adapters

When lower code needs an effect (a query, a clock, a message), the
direction of the import is inverted with a port.

- A **port** is a type declared by the code that needs the effect, next
  to that code: a function type or a small interface, in the vocabulary of
  the domain.
- An **adapter** implements the port with a real technology and lives in
  the adapter layer. It is named after what it adapts: a file-backed
  index, a client of a named service.
- The composition root, at the top, creates the adapters and passes them
  down as parameters.
- An adapter holds no business decision. When a branch about the rules of
  the domain appears in an adapter, it belongs behind the port.
- Do not reach for a global registry or a service locator to get the
  implementation. They hide the edge that the layering was meant to show.
- A fake adapter for tests is marked as such in its doc comment, and is
  typed against the same port, so it stops compiling when the port
  changes.

## The door of a module

A module with an inside worth protecting is a folder with one entry file,
`index.ts`, that re-exports its public names explicitly.

- Code outside the folder imports from the door only.
- Code inside the folder imports its siblings directly and never through
  its own door. Going through the door from inside creates a cycle.
- The door lists names. No `export *`: a new name of an inner file would
  become public unreviewed.
- Types are re-exported with `export type`, so the line between values
  and types stays visible at the border.
- Group and comment the door in the order of the module's own structure.
  A reader should see the shape of the module from that one file.

Not every folder is a module. A door is for a unit with rules of its own
(an aggregate, a feature, a package). A folder of loose helpers gets
none.

## The public surface

- Everything a door exports is a contract. Adding a name is a decision
  and is said in the change description.
- An export that exists only because a test needs it is a sign that the
  unit under test wants to be a module of its own.
- A name that is public only as a leftover is registered as debt: who
  owns it, and the objective condition for removing it (no import from
  outside in a repository-wide scan). Tolerating it in silence makes it
  permanent.
- Keep a rule single-owner until a second real consumer needs it. Do not
  generalize a boundary for a consumer that does not exist; when the
  second one arrives, generalize then, and wholly.

## Cycles

Two files that import each other work until one uses the other while
loading; then it throws `Cannot access 'x' before initialization`, or, in CommonJS
and in some bundles, a value is undefined far from the cause. A cycle made only
of type imports does not fail at run time and the compiler does not
report it, but it means the two files are one unit, or share a part that
wants to be a third.

Break a cycle by moving the shared types and constants into a leaf that
imports nothing of the project, or by inverting one edge with a port.

## One writer, one account

Two structural rules that are not about imports and prevent the same
class of defect:

- **One writer per piece of authoritative state.** When two triggers can
  both start the same change (a click and a navigation, a timer and a
  message), races gather exactly there. One of them owns the change; the
  other asks the owner.
- **One account per fact.** A "cosmetic" copy of a state, kept somewhere
  else for convenience, is a second account that drifts. Derive it, or
  make it the only one.

And the stance behind both: prefer a guarantee that holds by construction
over a convention that documentation asks people to respect.

## Mistakes

- Layers that exist only in a document.
- A check that exists and is wired into neither the hook nor the
  pipeline, or whose rules are stubs. Read the rules before trusting the
  green.
- "It is only a type" as the reason for an upward import.
- A shared `types` or `utils` module at the top that every layer imports,
  which makes the layering a formality.
- An adapter that decides business questions because it had the data at
  hand.
- A door on every folder, re-exporting everything.
