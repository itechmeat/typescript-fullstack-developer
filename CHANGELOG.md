# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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

[0.1.1]: https://github.com/itechmeat/typescript-fullstack-developer/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/itechmeat/typescript-fullstack-developer/releases/tag/v0.1.0
