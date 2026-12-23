# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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

[0.2.0]: https://github.com/itechmeat/typescript-fullstack-developer/compare/v0.1.1...v0.2.0
[0.1.1]: https://github.com/itechmeat/typescript-fullstack-developer/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/itechmeat/typescript-fullstack-developer/releases/tag/v0.1.0
