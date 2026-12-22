<!--
Template: the architecture section of a project's AGENTS.md (or the
instruction file the project's agents read). Paste it under its own heading
and replace the paths if the project uses others.
Reading: references/architecture/agents.md
-->

## Architecture

1. Read `docs/architecture.md` first, and the decision records of the part you
   change.
2. Before writing a helper, a hook, a schema or a component, search the
   repository for one that does it. Use what is there or extend it. Name in
   the report what you searched for.
3. New code goes into the slice that owns its data. Do not add a layer, a
   base class, a folder kind or a second library for something the project
   already does in one way.
4. Import another slice or package through its door only (`index.ts`, or the
   `exports` of the package).
5. A new line in `architecture.json` or `layers.json`, a new dependency and a
   new exception are decisions. Stop, propose the line with its reason, and
   wait for the owner. Do not make a check green by widening what it allows.
6. A new field or error of the API starts in `packages/contract`.
7. Run `bun run verify:structure` before reporting work as done. It must
   exit 0.
