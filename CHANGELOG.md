# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.3.2] - 2026-12-23

### Added

- `methodology`: `existing-project.md` says how to bring the skill into a project that
  has its own tools, habits and older versions. The README links it.

### Changed

- `SKILL.md`: the versions of the project win too. The agent writes for the installed
  version and offers an upgrade as a change of its own.

## [0.3.1] - 2026-12-23

### Security

- `pwa`: `push-message.ts` accepted a link such as `/\evil.example`, which a browser opens
  on another site. It asks the URL parser now.
- `hono`: the event stream of `realtime-routes.ts` and the example in the reference sent the
  text of an internal error to the browser. The error is caught inside the callback now, and
  `hono-audit.ts` reports a `streamSSE` without a catch.

### Fixed

- `hono`, `architecture`, `observability`: an empty variable (`PORT=`) gave 0 in place of the
  default. The settings match the text first and drop empty values, as `zod` asks.
- `security`: `fileInside` in `safe-path.ts` finds only a regular file, so that a folder, a
  missing file and a name that is too long are a 404 and not a 500. `pathInside` is for writing.
- `zod`: the advice for a deployment with `DEBUG=` drops empty values first; one rule in `zod`
  and `hono` says when a query number may be coerced.
- `legacy-scan.ts` reports `ctx.path` only inside a refinement, `auth-audit.ts` accepts an empty
  `trustedProviders` and only warns about a verification setting it cannot read, `hono-audit.ts`
  skips the rules for Hono 5 in a project on an older version, and `test-smells.ts` leaves a
  function of the project named `fit` alone.
- `auth`: the answer of `decisionOn` is `needs-second-factor` everywhere; unsent writes stay for
  their owner at sign-out.
- `hono`, `react`: the examples with a typed `fetch` and with a ref callback compile under the
  strict configuration.
- Contradictions and links to the wrong file in `accessibility`, `architecture`, `bun`, `css`,
  `database`, `formal-verification`, `lint-format`, `methodology`, `observability`, `pwa`,
  `quality-gates` and `routing`.

## [0.3.0] - 2026-12-23

### Added

- `maintenance/run-evals.ts` runs the scenarios of `evals/` with and without the
  skill, lets a judge compare the results without knowing which is which, and
  prints the table. 75 scenarios have starting files, at least one per topic.
- `maintenance/evaluation.md`: how the effect of the skill is measured, for reviewers:
  tasks, criteria, judges, the rule for proof, the models and the latest result.
- An issue template for the case that an agent went wrong with the skill: what it
  did, what was expected, what came out.
- `zod`: a new stored shape takes two releases when old and new code run side by
  side.
- `pwa`: updates without a click that keep typed input, and what the first release
  with an update prompt cannot do.
- `quality-gates`: `small-check.ts`, one rule of a project in one short file. It is the
  default now; the larger `check.ts` is for findings that a program reads.
- `observability`: what a small service with one timer needs in place of the templates.

### Changed

- `SKILL.md` is a digest of one page now: a working order and the traps that agents
  fall into. It settles most tasks alone. The topics are a reference book that is
  opened only when the page is not enough.
- The overview of each topic begins with where to read more and its rules. The order
  of a whole feature and the vocabulary moved to a `workflow.md` in each topic.
- `scripts/validate-skill.ts` checks the parts of the hub and the length of a trap.
- A review or a question changes no file, and the agent reads its own diff before the
  report.
- Checked against TanStack Router 1.172.1. `routing` says why a `select` that returns the
  query client does not compile and what to add.
- `maintenance/check-versions.ts`: a tool that comes as a dependency of another one is
  compared with the newest release its owner accepts (`within` in `tools.json`).
- `SKILL.md`: the request sets the size of the change. What a rule suggests beyond
  it is a line in the report and is not built. `methodology` and
  `formal-verification` say the same for specifications, laws and models in a
  project that does not keep them. A feature that nothing calls is not done.
- `zod`: a border that is in use already keeps accepting unknown keys, a file that
  people edit by hand gets a message with its name and every bad field, and a changed
  type is accepted in both forms for a while.
- `database`: an endpoint with `?page=` keeps it and gets an index; a repaired query is
  measured and its plan read again.
- `hono`: opening CORS does not bring a new refusal of writes with it.
- `hono`: a refused input says "Invalid request body" and, when the list of
  problems is cut, how many there are. `invalidInput()` replaces the direct use of
  `detailsOf()` in the templates.

### Fixed

- `react`, `architecture`: a record saved while the first load of the list was
  under way was missing from the list. The mutation cancels that load first.
- `SKILL.md`: sentences that were true only under a condition name it now: focus and Escape
  of a dialog and a popover, a root `tsconfig` that only holds references, a body that is
  no JSON, a dropped column, the encoding of a file name in a header.
- `database`: a file that cannot be opened as WAL left its handle open.
- `vitest`: what the flag `--expect.requireAssertions` and a faked `nextTick` do in 5.1.2, and
  the order in which fixtures are cleaned up.
- `shadcn-base-ui`: a message of `validate` is a custom error, one from `errors` is not.
- `vite`: the install without a template named too few packages and did not pin the minor.
- `typescript`: the ban on `any` names its one exception, and two links of the overview
  lead to the file that has the subject.
- `react`: text typed while a form is being saved was lost by the reset of the form.
  The inputs are read-only for that time.
- `architecture`: the form of the workspace lost a refused name and the focus on
  its button.
- `accessibility`: a held Enter key removed one item after another.
- `hono`: a thrown `HTTPException` lost its headers except `WWW-Authenticate`, and
  one with a 5xx status sent its message to the client and was not logged.
- `database`: the first change of a file to WAL ignores `busy_timeout`, so
  processes that started together could fail with `SQLITE_BUSY`.
- `zod`: the rules for flags and numbers now say that an empty environment variable
  is not a missing one, and that `z.stringbool()` refuses an empty or undefined
  value that `z.coerce.boolean()` read as `false`.
- `bun`: a body that is no JSON was answered with 500 when a handler followed the
  overview only. The overview says so now.
- `security`: a request to a given address tried only the first address of the
  name.

## [0.2.0] - 2026-12-23

### Added

- Topic `accessibility`: patterns that keep the focus, axe-core in component
  tests with what it finds and misses, the audit and the review of a running
  page, a list template with reordering and removal by keyboard.
- `scripts/accessibility/page-audit.ts`: axe in both colour schemes, the focus
  ring at every stop of Tab, focus traps, a window 320 px wide and wider text
  spacing.
- Topic `security`: requests to given addresses, file names and uploads, input
  near commands, patterns and object keys, markup and frames, secrets and what
  to do after a leak, skills and tools from outside. Templates with laws for a
  request to a given address and for a path that stays in its folder.
- `scripts/security/skill-audit.ts`: signs of hidden behaviour in a skill before
  it is installed.
- `assets/security/script-powers.json`: what each script of this skill can do,
  compared with the code by `maintenance/check-powers.ts`.
- `maintenance/checksums.ts`: the checksums of a release, and the comparison of
  a copy with them.
- `react`: loading speed, view transitions, numbers and dates for people.
  `css`: touch, scrolling and fields on a phone.
- `AGENTS.md`: the conditions of a compact `SKILL.md`. `scripts/validate-skill.ts`
  refuses a description above 500 characters and a hub above 6000 bytes.
- `formal-verification`: the overview says which file to read for what.
- `maintenance/moved-text.ts` shows that a split of references lost no line.
- `maintenance/check-docs.ts` compares `README.md`, `CHANGELOG.md` and the other
  documents with the repository. `AGENTS.md` has the steps before a commit and
  a push.

### Changed

- `SKILL.md` is a table of links with one row per topic: 4 KB instead of 28 KB,
  and a description of 392 characters instead of about 1000. It links the
  overview of each topic, and the overview links the other files.
- No reference is longer than 220 lines or 15,000 bytes, since some agents read
  only the start of a file. 17 references were split by subject: their sections
  moved unchanged, titles, first sentences and links were adapted.
  `scripts/validate-skill.ts` holds the limits.
- `scripts/validate-skill.ts` also asks that the hub links every overview, that
  every overview links the other references of its topic, and that the front
  matter has a version and only fields of the format.
- `maintenance/check-versions.ts` reports a topic that uses a tool whose entry
  does not name it.
- Checked against `@electric-sql/pglite-socket` 0.3.5. `database`: it takes one
  client at a time unless `maxConnections` is raised.
- `SKILL.md` asks to read the header of a script before its first run.
- Setup commands name a version of `create-vite` and `shadcn` instead of `latest`.

### Fixed

- `bun`: the advice for a static file handler compared the start of a path, which
  lets a neighbouring folder through. It leads to `templates/security/safe-path.ts`.
- `shadcn-base-ui`: the text of the destructive button had a contrast of 3.8:1
  in the light theme, now at least 4.8:1 in both themes, also hovered.
- `css`: the chevron of the accordion made a page 2 px wider than a window of
  320 px.

## [0.1.1] - 2026-12-22

### Changed

- The skill is installed with one command:
  `npx skills add itechmeat/typescript-fullstack-developer`.
- Checked against Node.js 26.15.1 (was 24.22), `@vitejs/plugin-react` 6.4.0,
  `@types/node` 26.6.12 and `@oxlint/migrate` 1.99.0.
- `maintenance/check-versions.ts` also asks for Node.js, for the actions of the
  workflows and for packages released together with a tool.

### Added

- `maintenance/check-versions.ts` reports a package or an action that the skill
  uses and `maintenance/tools.json` does not have.
- `vitest`: a reference to `Temporal` taken before the clock is faked keeps the
  real time.

## [0.1.0] - 2026-12-22

First public version.

### Added

- A router, `SKILL.md`, and 19 topics: methodology, TypeScript, formal
  verification, quality gates, architecture, Bun, linting and formatting, Zod,
  Hono, databases, authentication, observability, Vite, Vitest, React, routing,
  components on Base UI, CSS and progressive web apps.
- References, templates, assets, scripts and evaluation scenarios for the
  topics.
- `maintenance/tools.json`, the list of tools with the versions the skill was
  checked against, and `maintenance/check-versions.ts`, which compares it with
  the newest releases.
- `maintenance/check.ts`, one command for every check of the repository, and
  the laws of the scripts in `tests/`.

[0.3.2]: https://github.com/itechmeat/typescript-fullstack-developer/compare/v0.3.1...v0.3.2
[0.3.1]: https://github.com/itechmeat/typescript-fullstack-developer/compare/v0.3.0...v0.3.1
[0.3.0]: https://github.com/itechmeat/typescript-fullstack-developer/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/itechmeat/typescript-fullstack-developer/compare/v0.1.1...v0.2.0
[0.1.1]: https://github.com/itechmeat/typescript-fullstack-developer/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/itechmeat/typescript-fullstack-developer/releases/tag/v0.1.0
