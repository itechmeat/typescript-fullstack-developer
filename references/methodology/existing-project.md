# Bringing the skill into an existing project

Read this when a project that already has its own tools and habits starts to
use this skill, or when the skill and the project disagree. The project wins:
the skill is there to help with the next change, not to replace what works.

## A choice of the developer is not a deviation

The skill names one default per decision so that an agent does not have to choose when nobody
did. When the developer says otherwise, or the project already works another way, that is the
choice, and it needs no reason and no exception:

| Default of the skill | Another choice, for example |
| --- | --- |
| Bun installs the packages | pnpm, npm or Yarn |
| Bun runs the code | Node, or the runtime of the place it is deployed to |
| Browser mode for component tests | jsdom or happy-dom |
| Plain CSS and CSS Modules | Tailwind CSS or another utility framework |
| Oxlint checks the code | ESLint or Biome |
| Oxfmt formats it | Prettier or Biome |

Each row is a choice of its own: a project that installs with pnpm may run on Bun, and one
with Prettier may lint with Oxlint. The start commands and the deployment say what is used;
a lockfile says only who installs.

Write in the chosen tool, in the way its own documentation and the project do it. Do not
praise the default because it is the default, do not move the project to it, and do not add it
beside the chosen one. When the chosen tool cannot do what the task demands, such as a test of
the layout in jsdom, name that limit and propose the smallest remedy that fits the choice.
Rules of the skill that do not depend on the tool still hold: what a test must prove,
contrast, focus, checked input. An audit that asks for the default is run without that rule,
or not at all: `db-scan.ts`, `component-audit.ts` and `vitest-audit.ts` take `--skip <rule>`
and name on stderr what was left out. `builtin-scan.ts`, `component-audit.ts` and
`lint-setup-audit.ts` exit 2 where the project does not use the tool that they judge. That is
neither a pass nor a fault.

What the skill states was run with the defaults, and it has no guide for most other choices.
There are three: `references/bun/pnpm.md`; for Node `references/hono/serving-on-bun.md`
("On Node") and `references/database/postgres.md` ("With pg on Node").
Its scripts need Bun; where the project has none, they can run on a machine that has it,
and nothing of the project has to change for them.

## The steps

1. **Write the differences down once.** Without it every session decides again,
   and each one differently. Paste this into the project's `AGENTS.md` (or the
   file its agents read) and keep only the lines that are true:

   ```md
   ## typescript-fullstack-developer

   - It is a reference. The rules, tools and versions of this project win.
   - We stay on: <tool and major version, with the reason>.
   - We use <tool> where the skill names <tool>.
   - Its templates are for new parts only.
   - Accepted risk: <what, by whom, why>.
   ```

2. **Rules apply to the lines a change touches.** Code that works is not
   rewritten because the skill would have written it differently: that hides the
   real change in the diff. A hole in old code is reported, and closed as a task
   of its own. A risk that the owner accepted in writing (a rule, a decision
   record, a comment with the reason) stays as decided: name it once, change nothing.
3. **Templates are for new parts.** Read the versions in a template and its topic
   first, take the lines that are needed, and do not add a second library for a
   job that one in the project already does. The package manager stays as well: the
   commands of this skill are written for Bun, and
   [../bun/pnpm.md](../bun/pnpm.md) has those for pnpm.
4. **The audits ask questions.** Run them once and read each finding against
   the code: they read text with patterns and can be wrong. Repair the real ones,
   and only then put an audit into the gate. Old findings that stay get a list
   that can only shrink: [../quality-gates/exceptions-and-ratchets.md](../quality-gates/exceptions-and-ratchets.md).
   `migration-audit.ts` gets `--base <main branch>` here: a migration that was
   applied may not be edited, not even for a marker.
5. **An old version is not a fault.** Write for the version that is installed;
   its declarations in `node_modules` say what exists. When an upgrade is worth it,
   for a fix, for support that ends or for an API the task needs, offer it as a
   change of its own. The topic of the tool says how to upgrade where a major
   version changed much.
6. **Another skill of the project** goes first in its own area. Name in
   `AGENTS.md` which one is for what, so that an agent does not load both for one
   question.
7. **Keep the project's own checks off the installed copy.** The folder of the
   skill holds TypeScript, templates and seeded faults, so a linter, a type check, a
   test runner or a text scan that walks the whole repository can turn red.
   Exclude the folder in each of them and run the gate once before the skill is
   committed. For Oxlint do it on the command, `--ignore-pattern '.agents/**'` with the
   folder of your agent: an `ignorePatterns` in the project's configuration misses the
   parts of the skill that carry their own (run with Oxlint 1.100.0).
