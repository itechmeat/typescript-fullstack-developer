# The workspace template, file by file

Read this after creating a workspace, to know what each file is for and what to
change first. The reasons for the layout are in
[repository-layout.md](repository-layout.md). It was installed, checked, tested
and built with Bun 1.5.0, TypeScript 7.1.2, Zod 4.6.7, Hono 5.0.5, React 19.3.1,
Vite 8.4.5 and Vitest 5.1.2.

## Contents

- Creating it
- What to change first
- The root
- The contract
- The API
- The front end
- What comes from other topics
- What is left out

## Creating it

```bash
bun <skill>/scripts/architecture/scaffold.ts --out ../shop --name shop
cd ../shop && git init && bun install && bun run format
bunx playwright install chromium
bun run verify:full
```

The script refuses a folder that is not empty. Do not copy the template folder by
hand: its manifests have another name, and many files come from other folders of
the skill.

If `bun install` answers "blocked by minimum-release-age", a pinned version is
younger than three days. Wait, or pin the version before it.

## What to change first

1. The dates and the marks `SUBJECT` in `docs/`.
2. The slice `subjects`: rename it on both sides, in the contract and in
   `architecture.json`. The checks name what was forgotten.
3. The store in memory: replace it with a repository of the topic `database` before
   real data. The door and `compose.ts` change, and the law runs on the new one.
4. The public routes: there is no sign-in yet. Add the topic `auth` before the first
   real user. Where the files of these topics go:
   [merging-topics.md](merging-topics.md).

## The root

| File | What it is |
| --- | --- |
| `templates/architecture/workspace/package.template.json` | The catalog, the scripts of the gate, the tools. Becomes `package.json` |
| `templates/architecture/workspace/architecture.json` | The allowed edges between packages and slices |
| `templates/architecture/workspace/tsconfig.json` | References to every package, no file of its own |
| `templates/architecture/workspace/scripts/tsconfig.json` | The program of the check scripts |
| `templates/architecture/workspace/bunfig.toml` | Isolated linker, no automatic install, minimum age of a release |
| `templates/architecture/workspace/gitignore` | Becomes `.gitignore` |
| `templates/architecture/workspace/docs/decisions/0001-one-server-one-front-end.md` | A filled record: the shape |
| `templates/architecture/workspace/docs/decisions/0002-the-contract-is-a-schema-package.md` | A filled record: the contract |

## The contract

| File | What it is |
| --- | --- |
| `templates/architecture/workspace/packages/contract/package.template.json` | The door in `exports`, Zod as the only dependency |
| `templates/architecture/workspace/packages/contract/tsconfig.json` | Two programs: the library and its tests |
| `templates/architecture/workspace/packages/contract/tsconfig.lib.json` | No global types, so `Bun` and `document` are errors |
| `templates/architecture/workspace/packages/contract/tsconfig.test.json` | The tests, on Bun |
| `templates/architecture/workspace/packages/contract/src/index.ts` | The door |
| `templates/architecture/workspace/packages/contract/src/subjects.ts` | Paths and schemas of one resource |
| `templates/architecture/workspace/packages/contract/src/errors.ts` | The codes, the shape of a failure, and the reader that knows unknown codes |
| `templates/architecture/workspace/packages/contract/src/errors.test.ts` | The law of that reader, with a seeded fault |

## The API

| File | What it is |
| --- | --- |
| `templates/architecture/workspace/apps/api/package.template.json` | Hono, the contract, `bun test` |
| `templates/architecture/workspace/apps/api/tsconfig.json` | Bun types |
| `templates/architecture/workspace/apps/api/layers.json` | Domain, application, platform, adapters, composition; doors of the slices |
| `templates/architecture/workspace/apps/api/src/main.ts` | Reads the settings, listens, stops |
| `templates/architecture/workspace/apps/api/src/compose.ts` | The composition root |
| `templates/architecture/workspace/apps/api/src/app.ts` | What holds for every request, and the routes of the slices |
| `templates/architecture/workspace/apps/api/src/platform/config.ts` | The only reader of the environment |
| `templates/architecture/workspace/apps/api/src/features/subjects/index.ts` | The door of the slice |
| `templates/architecture/workspace/apps/api/src/features/subjects/domain/subject.ts` | Types and transitions |
| `templates/architecture/workspace/apps/api/src/features/subjects/domain/subject-store.ts` | The port |
| `templates/architecture/workspace/apps/api/src/features/subjects/application/subject-use-cases.ts` | The use cases |
| `templates/architecture/workspace/apps/api/src/features/subjects/adapters/memory-subject-store.ts` | The first adapter of the port |
| `templates/architecture/workspace/apps/api/src/features/subjects/adapters/subject-routes.ts` | HTTP, and the table from refusal to code |
| `templates/architecture/workspace/apps/api/src/features/subjects/test/store-law.ts` | The law that every adapter of the port keeps |
| `templates/architecture/workspace/apps/api/src/app.test.ts` | The body limit, the time budget, the security headers and the 404 |
| `templates/architecture/workspace/apps/api/src/platform/config.test.ts` | An empty setting means the default |
| `templates/architecture/workspace/apps/api/src/features/subjects/test/memory-subject-store.test.ts` | The law on the store in memory, with seeded faults |
| `templates/architecture/workspace/apps/api/src/features/subjects/test/subjects.test.ts` | The slice over HTTP, answers parsed with the contract |

## The front end

| File | What it is |
| --- | --- |
| `templates/architecture/workspace/apps/web/package.template.json` | React, the query client, Vite, Vitest |
| `templates/architecture/workspace/apps/web/layers.json` | Shared, features, composition; doors of the slices |
| `templates/architecture/workspace/apps/web/bunfig.toml` | Stops `bun test`, because these tests run on Vitest |
| `templates/architecture/workspace/apps/web/public/favicon.svg` | A placeholder that `index.html` links |
| `templates/architecture/workspace/apps/web/src/main.tsx` | Mounts the application |
| `templates/architecture/workspace/apps/web/src/App.tsx` | Places slices on a page |
| `templates/architecture/workspace/apps/web/src/features/subjects/index.ts` | The door of the slice |
| `templates/architecture/workspace/apps/web/src/features/subjects/subject-queries.ts` | Keys, reading, writing, texts of errors |
| `templates/architecture/workspace/apps/web/src/features/subjects/SubjectsPanel.tsx` | A region that owns its data |
| `templates/architecture/workspace/apps/web/src/features/subjects/SubjectsPanel.browser.test.tsx` | The region in a browser, against a fake API typed with the contract |

## What comes from other topics

`scaffold.ts --list` prints each file with its source. In short: the strict compiler
options, the linter and formatter configuration, the error shape and the time budget of
the API, the fetch function, the error boundary and the root of React, the configuration of
Vite and Vitest, and the layer check. They are copied from the templates of their topics, so
their rules are there and not here.

## What is left out

- A database, sign-in, a router, a design system, a log: each is a topic with templates of
  its own, and each is a decision of the project.
  [merging-topics.md](merging-topics.md) has the places and the edits.
- Git hooks and the CI workflow: the topic `lint-format` has both. The gate they call is
  `bun run verify`.
- A container file: the topic `bun`.
