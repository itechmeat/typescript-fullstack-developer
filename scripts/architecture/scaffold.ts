#!/usr/bin/env bun
/**
 * Creates a workspace: an API, a front end and the package with their
 * contract, with the configuration and the checks that the other topics of
 * this skill own. The files of other topics are copied from their
 * templates, so there is one source for each.
 *
 *   bun scaffold.ts --list
 *   bun scaffold.ts --out <new folder> [--name <name>]
 *
 * Without --out it writes nothing. The target must not exist or must be
 * empty. It installs nothing, starts no command and makes no Git
 * repository; it prints the next steps. `--name shop` names the root package
 * `shop` and the packages `@shop/api`, `@shop/web`, `@shop/contract`
 * (default: workspace and `@app/...`).
 *
 * Exit codes:
 *   0  the workspace was created, or the list was printed
 *   1  a template of the skill does not hold the text that the script
 *      replaces. Nothing was written
 *   2  input error (no argument, a target that is not empty, a bad name, a
 *      template that is missing, a folder that cannot be written)
 *
 * Needs only Bun, and the folder of the skill around it.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

import { InputError, readArgs, runScript } from "./source.ts";

const USAGE = `Usage: bun scaffold.ts --list
       bun scaffold.ts --out <new folder> [--name <name>]

Creates a workspace with an API, a front end and their contract package.

  --out <folder>  where to create it. It must not exist or must be empty
  --name <name>   lower case letters, digits and hyphens, a letter first (default: workspace, scope @app)
  --list          print each file and the template it comes from, write nothing
  --help          print this text

Exit codes: 0 created or listed, 1 a template has changed, 2 input error.`;

const SKILL = resolve(import.meta.dir, "../..");
const WORKSPACE = "templates/architecture/workspace";

interface Copy {
  readonly from: string;
  readonly to: string;
  /** Exact texts of the template and what stands there in the workspace. */
  readonly replace?: readonly (readonly [string | RegExp, string])[];
}

/** Files that cannot carry their real name inside the skill. */
const REAL_NAMES: Readonly<Record<string, string>> = {
  "package.template.json": "package.json",
  gitignore: ".gitignore",
};

const DOC_COMMENT = /<!--\nTemplate:[\s\S]*?-->\n+/;

const FROM_OTHER_TOPICS: readonly Copy[] = [
  { from: "templates/typescript/tsconfig.app.json", to: "tsconfig.base.json" },
  { from: "templates/lint-format/oxfmtrc.json", to: ".oxfmtrc.json" },
  { from: "templates/bun/bun-version", to: ".bun-version" },
  { from: "templates/hono/error-body.ts", to: "apps/api/src/platform/error-body.ts" },
  { from: "templates/hono/errors.ts", to: "apps/api/src/platform/errors.ts" },
  { from: "templates/hono/deadline.ts", to: "apps/api/src/platform/deadline.ts" },
  { from: "templates/react/fetch-json.ts", to: "apps/web/src/shared/fetch-json.ts" },
  { from: "templates/react/query-client.ts", to: "apps/web/src/shared/query-client.ts" },
  { from: "templates/react/ErrorBoundary.tsx", to: "apps/web/src/shared/ErrorBoundary.tsx" },
  { from: "templates/react/app-root.tsx", to: "apps/web/src/shared/app-root.tsx" },
  {
    from: "templates/react/render-with-providers.tsx",
    to: "apps/web/src/test/render-with-providers.tsx",
    replace: [[`"./query-client.ts"`, `"../shared/query-client.ts"`]],
  },
  {
    from: "templates/vite/index.html",
    to: "apps/web/index.html",
    replace: [
      [/<!--\n {2}Template:[\s\S]*?-->\n/, ""],
      ["<title>Subject</title>", "<title>Workspace</title>"],
    ],
  },
  { from: "templates/vite/vite.config.ts", to: "apps/web/vite.config.ts" },
  { from: "templates/vite/tsconfig.json", to: "apps/web/tsconfig.json" },
  { from: "templates/vite/tsconfig.app.json", to: "apps/web/tsconfig.app.json" },
  { from: "templates/vite/tsconfig.test.json", to: "apps/web/tsconfig.test.json" },
  { from: "templates/vite/tsconfig.node.json", to: "apps/web/tsconfig.node.json" },
  { from: "templates/vitest/vitest.config.ts", to: "apps/web/vitest.config.ts" },
  { from: "templates/vitest/bun-test-guard.ts", to: "apps/web/bun-test-guard.ts" },
  { from: "scripts/quality-gates/layer-check.ts", to: "scripts/structure/layer-check.ts" },
  { from: "scripts/architecture/source.ts", to: "scripts/structure/source.ts" },
  { from: "scripts/architecture/workspace-check.ts", to: "scripts/structure/workspace-check.ts" },
  { from: "scripts/architecture/slice-graph.ts", to: "scripts/structure/slice-graph.ts" },
  { from: "scripts/architecture/decision-check.ts", to: "scripts/structure/decision-check.ts" },
  {
    from: "scripts/architecture/duplicate-exports.ts",
    to: "scripts/structure/duplicate-exports.ts",
  },
  {
    from: "assets/architecture/architecture.schema.json",
    to: "scripts/structure/architecture.schema.json",
  },
  {
    from: "templates/architecture/architecture-overview.md",
    to: "docs/architecture.md",
    replace: [
      [DOC_COMMENT, ""],
      [
        "1. [SUBJECT: the title of the first record](decisions/0001-SUBJECT.md)",
        "1. [One server and one front end](decisions/0001-one-server-one-front-end.md)\n2. [The contract is a schema package](decisions/0002-the-contract-is-a-schema-package.md)",
      ],
    ],
  },
  {
    from: "templates/architecture/agents-section.md",
    to: "AGENTS.md",
    replace: [[DOC_COMMENT, "# Working in this repository\n\n"]],
  },
];

function read(path: string): string {
  const file = join(SKILL, path);
  if (!existsSync(file)) throw new InputError(`the skill has no ${path}`);
  return readFileSync(file, "utf8");
}

/** The lint configuration: the base of the topic lint-format with the React entry of the topic react. */
function lintConfig(): string {
  const react = read("templates/react/oxlintrc.react.json");
  const entry = /"overrides": \[\n([\s\S]*)\n {2}\]\n\}\s*$/.exec(react)?.[1];
  if (entry === undefined) throw new Changed("templates/react/oxlintrc.react.json");
  const files = replaced(entry, "templates/react/oxlintrc.react.json", [
    ["// SUBJECT: the folders of React code.", "// The folders of React code."],
    [`["src/**/*.tsx", "src/**/*.ts"]`, `["apps/web/src/**/*.tsx", "apps/web/src/**/*.ts"]`],
  ]);
  const base = "templates/lint-format/oxlintrc.app.json";
  return replaced(read(base), base, [[`"overrides": [\n`, `"overrides": [\n${files},\n`]]);
}

/** A template of another topic that no longer holds the text this script replaces. */
class Changed extends Error {
  constructor(template: string) {
    super(`${template} no longer holds the text that scaffold.ts replaces`);
  }
}

function replaced(text: string, from: string, pairs: Copy["replace"] = []): string {
  let result = text;
  for (const [before, after] of pairs) {
    const next = result.replace(before, () => after);
    if (next === result) throw new Changed(from);
    result = next;
  }
  return result;
}

function filesUnder(folder: string): string[] {
  return readdirSync(folder)
    .toSorted()
    .flatMap((name) => {
      const path = join(folder, name);
      if (name === "node_modules" || name === "dist") return [];
      return statSync(path).isDirectory() ? filesUnder(path) : [path];
    });
}

function ownCopies(): Copy[] {
  const folder = join(SKILL, WORKSPACE);
  if (!existsSync(folder)) throw new InputError(`the skill has no ${WORKSPACE}`);
  return filesUnder(folder).map((file) => {
    const path = relative(folder, file).split("\\").join("/");
    const name = path.split("/").at(-1) ?? "";
    const to = path.slice(0, path.length - name.length) + (REAL_NAMES[name] ?? name);
    return { from: `${WORKSPACE}/${path}`, to };
  });
}

const NAME = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;

/** Package names appear in code, manifests and configuration; nothing else starts with `@app/`. */
function named(text: string, to: string, name: string | undefined): string {
  if (name === undefined) return text;
  const scoped = text.replaceAll("@app/", `@${name}/`);
  return to === "package.json"
    ? scoped.replace(`"name": "workspace"`, `"name": "${name}"`)
    : scoped;
}

runScript(USAGE, (argv) => {
  const args = readArgs(argv, ["--out", "--name"], ["--list"]);
  const copies = [...ownCopies(), ...FROM_OTHER_TOPICS];
  if (args.has("--list")) {
    for (const { from, to } of copies) console.log(`${to}  <-  ${from}`);
    console.log(
      ".oxlintrc.json  <-  templates/lint-format/oxlintrc.app.json, templates/react/oxlintrc.react.json",
    );
    return 0;
  }
  const out = args.value("--out");
  if (out === undefined) throw new InputError("name the new folder with --out, or use --list");
  const name = args.value("--name");
  if (name !== undefined && !NAME.test(name))
    throw new InputError(
      `--name "${name}": use lower case letters, digits and hyphens, a letter first`,
    );
  const target = resolve(out);
  if (existsSync(target) && (!statSync(target).isDirectory() || readdirSync(target).length > 0))
    throw new InputError(`${target} is not an empty folder`);

  let files: (readonly [string, string])[];
  try {
    files = copies.map(({ from, to, replace }) => [
      to,
      named(replaced(read(from), from, replace), to, name),
    ]);
    files.push([".oxlintrc.json", lintConfig()]);
  } catch (error) {
    if (!(error instanceof Changed)) throw error;
    console.error(error.message);
    return 1;
  }
  for (const [to, text] of files) {
    const path = join(target, to);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  }
  console.log(`${files.length} files in ${target}

Next:
  1. git init, then bun install
     ("blocked by minimum-release-age": a pinned version is younger than three
     days; see references/architecture/workspace.md, "Creating it")
  2. bun run format                     (once: a new name changes the length of lines)
  3. bunx playwright install chromium   (once per machine, for the tests of the front end)
  4. bun run verify:full
  5. replace the dates and the marks SUBJECT in docs/
  6. add the Git hooks and the CI workflow of the topic lint-format, and the
     log of the topic observability: the skeleton prints with console`);
  return 0;
});
