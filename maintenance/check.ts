#!/usr/bin/env bun
/**
 * For maintainers of the skill: runs every check of the repository, the
 * same ones locally and in the pipeline.
 *
 *   bun maintenance/check.ts [--keep] [--laws <names>]
 *
 * The repository has no package.json, so the checks that need packages run
 * in a temporary project. It gets the versions named in
 * maintenance/tools.json and copies of the code to check. The parts do not
 * depend on each other and run at the same time:
 *
 *   structure  scripts/validate-skill.ts
 *   versions   maintenance/check-versions.ts --offline
 *   powers     maintenance/check-powers.ts
 *   docs       maintenance/check-docs.ts
 *   foreign    scripts/security/skill-audit.ts on the skill itself
 *   format     the formatter with the configuration the skill ships
 *   lint       the linter with the configuration the skill ships
 *   types      the type check under the strict options the skill ships
 *   laws       every file of tests/, each in its own process, with at most a minute for one test
 *
 * --keep  do not delete the temporary project, and print its path.
 * --laws  only the laws of these files of tests/, by commas and without ".test.ts". The pipeline runs
 *         those of the sandbox on macOS this way. An unknown name is an input error.
 *
 * It fails closed: a part that cannot start is a failed part, and a
 * tests/ folder without a test file is an input error.
 *
 * Exit codes:
 *   0  every part passed
 *   1  at least one part failed; its output is printed
 *   2  input error, or the packages could not be installed
 *
 * Needs Bun and network access. It changes nothing in the repository.
 */

import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { join, resolve } from "node:path";

const USAGE = `Usage: bun maintenance/check.ts [--keep] [--laws <names>]

Runs every check of the repository in a temporary project.

Exit codes: 0 all passed, 1 a part failed, 2 input error or failed install.`;

const PACKAGES = [
  "typescript",
  "@types/bun",
  "fast-check",
  "oxlint",
  "oxlint-tsgolint",
  "oxfmt",
  "drizzle-orm",
  "drizzle-kit",
  "@tanstack/router-generator",
  "playwright",
];
const CODE = ["scripts", "maintenance", "tests"];
// Starting files and finished works of the evaluation. They have their own packages and their own checks.
const MATERIAL = ["maintenance/projects", "maintenance/checks/known"];
const FORMATTED = [...CODE, "assets", "evals", "templates"];
const NOT_FORMATTED = [
  // The task is about files that nobody formatted.
  "evals/lint-format/files/format-only-the-files-of-the-change/**",
  // Written by a generator, which owns the layout.
  "templates/database/drizzle/meta/**",
  "**/*.gen.ts",
  // Laid out as a package.json, which it becomes; the formatter treats that name differently.
  "**/package.template.json",
];

/** Laws start programs, and on a busy computer the five seconds of the runner are too few for that. */
const LIMIT = "60000";

class InputError extends Error {}

interface Part {
  readonly name: string;
  readonly command: readonly string[];
  readonly cwd: string;
}

interface Outcome {
  readonly name: string;
  readonly code: number;
  readonly output: string;
  readonly seconds: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** The package and version pairs of maintenance/tools.json that the checks install. */
function pinned(root: string): string[] {
  const list: unknown = JSON.parse(readFileSync(join(root, "maintenance/tools.json"), "utf8"));
  const tools: unknown = isRecord(list) ? list["tools"] : undefined;
  if (!Array.isArray(tools)) throw new InputError("maintenance/tools.json: has no list of tools");
  const versions = new Map<unknown, unknown>(
    tools.filter(isRecord).map((tool) => [tool["package"], tool["version"]]),
  );
  return PACKAGES.map((name) => {
    const version = versions.get(name);
    if (typeof version !== "string") {
      throw new InputError(`maintenance/tools.json: has no version of ${name}`);
    }
    return `${name}@${version}`;
  });
}

async function run(part: Part, env: Record<string, string | undefined>): Promise<Outcome> {
  const started = performance.now();
  const seconds = () => (performance.now() - started) / 1000;
  try {
    const child = Bun.spawn([...part.command], {
      cwd: part.cwd,
      env,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [out, err, code] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]);
    return { name: part.name, code, output: `${out}${err}`, seconds: seconds() };
  } catch (error) {
    return { name: part.name, code: 1, output: String(error), seconds: seconds() };
  }
}

/** Runs the parts with at most `limit` of them at the same time. */
async function runAll(
  parts: readonly Part[],
  limit: number,
  env: Record<string, string | undefined>,
): Promise<Outcome[]> {
  const waiting = [...parts];
  const outcomes: Outcome[] = [];
  const worker = async () => {
    for (let part = waiting.shift(); part !== undefined; part = waiting.shift()) {
      // One worker takes one part at a time; the limit is the number of workers.
      const outcome = await run(part, env);
      outcomes.push(outcome);
      console.log(
        `${outcome.code === 0 ? "ok    " : "FAILED"}  ${outcome.name} (${outcome.seconds.toFixed(1)}s)`,
      );
    }
  };
  await Promise.all(Array.from({ length: limit }, worker));
  return outcomes;
}

function prepare(root: string, project: string): void {
  for (const folder of FORMATTED) {
    cpSync(join(root, folder), join(project, folder), { recursive: true });
  }
  // The files of maintenance/ are programs like those of scripts/: they print their results.
  const lint = readFileSync(join(root, "templates/lint-format/oxlintrc.lib.json"), "utf8");
  const programs = '"files": ["scripts/**"]';
  if (!lint.includes(programs)) {
    throw new InputError(`oxlintrc.lib.json: has no override with ${programs}`);
  }
  writeFileSync(
    join(project, ".oxlintrc.json"),
    lint.replace(programs, '"files": ["scripts/**", "maintenance/**"]'),
  );
  cpSync(join(root, "templates/lint-format/oxfmtrc.json"), join(project, ".oxfmtrc.json"));
  cpSync(
    join(root, "templates/typescript/tsconfig.lib.json"),
    join(project, "tsconfig.strict.json"),
  );
  const files: Record<string, unknown> = {
    "package.json": { name: "skill-check", private: true, type: "module" },
    "tsconfig.json": {
      extends: "./tsconfig.strict.json",
      compilerOptions: {
        lib: ["esnext"],
        types: ["bun"],
        rootDir: ".",
        noEmit: true,
        declaration: false,
        declarationMap: false,
        isolatedDeclarations: false,
      },
      include: CODE,
      exclude: MATERIAL,
    },
  };
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(join(project, name), JSON.stringify(content, null, 2));
  }
}

async function main(argv: readonly string[]): Promise<number> {
  if (argv.includes("--help")) {
    console.log(USAGE);
    return 0;
  }
  const rest = argv.filter((argument) => argument !== "--keep");
  const only = rest[0] === "--laws" ? rest[1]?.split(",") : undefined;
  if (rest.length !== (only === undefined ? 0 : 2))
    throw new InputError(`unknown argument or no value: ${rest.join(" ")}\n${USAGE}`);

  const root = resolve(import.meta.dir, "..");
  const found = readdirSync(join(root, "tests")).filter((name) => name.endsWith(".test.ts"));
  if (found.length === 0) throw new InputError("tests/: has no test file");
  const laws = only?.map((name) => `${name}.test.ts`) ?? found;
  const missing = laws.filter((name) => !found.includes(name));
  if (missing.length > 0) throw new InputError(`tests/: has no ${missing.join(", ")}`);
  const packages = pinned(root);

  const project = mkdtempSync(join(tmpdir(), "skill-check-"));
  try {
    prepare(root, project);
    const env = { ...process.env, SKILL_ROOT: root };
    const install = await run(
      {
        name: "install",
        // The versions are exact and reviewed in tools.json, so the waiting time for new releases is off.
        command: ["bun", "add", "-d", "--exact", "--minimum-release-age", "0", ...packages],
        cwd: project,
      },
      env,
    );
    if (install.code !== 0) throw new InputError(`the install failed\n${install.output}`);

    const bin = (name: string) => join(project, "node_modules/.bin", name);
    const ignored = NOT_FORMATTED.map((pattern) => `!${pattern}`);
    const others: Part[] = [
      { name: "structure", command: ["bun", "scripts/validate-skill.ts"], cwd: root },
      {
        name: "versions",
        command: ["bun", "maintenance/check-versions.ts", "--offline"],
        cwd: root,
      },
      { name: "powers", command: ["bun", "maintenance/check-powers.ts"], cwd: root },
      { name: "docs", command: ["bun", "maintenance/check-docs.ts"], cwd: root },
      {
        name: "foreign",
        command: ["bun", "scripts/security/skill-audit.ts", "."],
        cwd: root,
      },
      {
        name: "format",
        command: [bin("oxfmt"), "--check", ...FORMATTED, ...ignored],
        cwd: project,
      },
      {
        name: "lint",
        command: [bin("oxlint"), ...CODE, ...MATERIAL.map((path) => `--ignore-pattern=${path}/**`)],
        cwd: project,
      },
      { name: "types", command: [bin("tsc"), "--noEmit"], cwd: project },
    ];
    const parts: Part[] = [
      ...(only === undefined ? others : []),
      ...laws.map((name) => ({
        name: `laws ${name}`,
        command: ["bun", "test", "--timeout", LIMIT, `./tests/${name}`],
        cwd: project,
      })),
    ];
    const outcomes = await runAll(parts, Math.min(6, availableParallelism()), env);
    const failed = outcomes.filter((outcome) => outcome.code !== 0);
    for (const { name, output } of failed) console.error(`\n--- ${name}\n${output.trimEnd()}`);
    console.log(
      failed.length === 0
        ? `\nok: ${parts.length} part(s) passed`
        : `\n${failed.length} of ${parts.length} part(s) failed`,
    );
    return failed.length === 0 ? 0 : 1;
  } finally {
    if (argv.includes("--keep")) console.log(`kept: ${project}`);
    else rmSync(project, { recursive: true, force: true });
  }
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  console.error(error instanceof InputError ? error.message : error);
  process.exitCode = 2;
}
