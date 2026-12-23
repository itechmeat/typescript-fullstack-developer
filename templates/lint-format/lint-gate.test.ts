/**
 * Template: proves that the lint and format gate of the project can fail.
 *
 * A gate that cannot fail proves nothing. This test runs the project's own
 * Oxlint and Oxfmt, with the project's own configuration files, on seeded
 * faults written into a temporary folder inside the project, and checks
 * that each fault fails the run and that a clean control passes.
 *
 * It fails when a configuration file is missing, when type-aware linting is
 * off or has no backend, when a rule or category is set to "warn", when
 * warnings are not denied, and when unused directives are not errors.
 *
 * How to adapt:
 * 1. Copy it where the runner of the package finds its tests. It runs from
 *    the project root. It uses only `node:` modules, so it runs under both
 *    runners of this skill: keep the import from "bun:test" where the
 *    package tests with `bun test`; change it to "vitest" where the package
 *    tests with Vitest (a Vite and React front end) and put the file in the
 *    folder of its Node project, such as `src/` (references/vitest/overview.md).
 *    Then run the formatter once: it moves that import below the `node:`
 *    imports. The blank line under this comment keeps the comment on top.
 * 2. Add `lint-gate-*` to `.gitignore`: a killed run leaves the folder
 *    behind, and a lint run at the same time would read it. Files named on
 *    the command line, as here, are checked all the same.
 * 3. Add one seeded fault to the SUBJECT block for each rule the project
 *    relies on that is not covered yet.
 *
 * Needs: oxlint, oxfmt and a type-aware backend in devDependencies,
 * `.oxlintrc.json` and `.oxfmtrc.json` at the project root.
 * Reading: references/lint-format/gate.md
 */

// SUBJECT: "vitest" in a package whose runner is Vitest.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// SUBJECT: seeded faults, each with the rule that must report it ------------

interface SeededFault {
  readonly name: string;
  readonly source: string;
  readonly rule: string;
}

const LINT_FAULTS: readonly SeededFault[] = [
  {
    name: "floating-promise",
    source:
      "export async function save(): Promise<void> {}\nexport function handler(): void {\n  save();\n}\n",
    rule: "no-floating-promises",
  },
  {
    name: "unsafe-any",
    source:
      "export function read(raw: string): number {\n  const value = JSON.parse(raw);\n  return value.count;\n}\n",
    rule: "no-unsafe-assignment",
  },
  {
    name: "unused-directive",
    source: "// oxlint-disable-next-line no-debugger\nexport const answer = 42;\n",
    rule: "Unused oxlint-disable directive",
  },
];

const LINT_CLEAN = "export function add(a: number, b: number): number {\n  return a + b;\n}\n";
const FORMATTED = "export const point = { x: 1, y: 2 };\n";
const UNFORMATTED = "export const point = {x:1,y:2}\n";

// ---------------------------------------------------------------------------

interface Run {
  readonly code: number;
  readonly output: string;
}

let folder = "";

function write(name: string, source: string): string {
  const path = join(folder, name);
  writeFileSync(path, source);
  return path;
}

function run(command: readonly string[]): Run {
  const [program = "", ...args] = command;
  const result = spawnSync(program, args, { encoding: "utf8" });
  return {
    // null when the process was ended by a signal or did not start: never a pass.
    code: result.status ?? -1,
    output: `${result.stdout ?? ""}${result.stderr ?? ""}`,
  };
}

function oxlint(...args: readonly string[]): Run {
  return run(["bunx", "oxlint", "-f", "unix", ...args]);
}

function oxfmtCheck(path: string): Run {
  return run(["bunx", "oxfmt", "--check", path]);
}

/** Every severity value in a printed configuration, at any depth. */
function severities(value: unknown, found: string[] = []): string[] {
  if (typeof value === "string") {
    if (value === "warn") found.push(value);
  } else if (Array.isArray(value)) {
    // [severity, options]: the options of a rule hold no severity.
    const items: unknown[] = typeof value[0] === "string" ? value.slice(0, 1) : value;
    for (const item of items) severities(item, found);
  } else if (typeof value === "object" && value !== null) {
    for (const item of Object.values(value)) severities(item, found);
  }
  return found;
}

beforeAll(() => {
  folder = mkdtempSync(join(process.cwd(), "lint-gate-"));
});

afterAll(() => {
  rmSync(folder, { recursive: true, force: true });
});

describe("lint gate", () => {
  test("a clean file passes, so the faults below fail for their own reason", () => {
    const result = oxlint(write("clean.ts", LINT_CLEAN));
    expect(result.output).toBe("");
    expect(result.code).toBe(0);
  });

  for (const fault of LINT_FAULTS) {
    test(`fails on the seeded fault ${fault.name}`, () => {
      const result = oxlint(write(`${fault.name}.ts`, fault.source));
      expect(result.output).toContain(fault.rule);
      expect(result.code).toBe(1);
    });
  }

  test("the effective configuration denies warnings and holds no warning", () => {
    const result = run(["bunx", "oxlint", "--print-config", write("probe.ts", LINT_CLEAN)]);
    expect(result.code).toBe(0);
    const printed: unknown = JSON.parse(result.output);
    expect(printed).toMatchObject({ options: { typeAware: true, denyWarnings: true } });
    expect(severities(printed)).toEqual([]);
  });
});

describe("format gate", () => {
  test("the formatter has its configuration file, not only its defaults", () => {
    expect(existsSync(".oxfmtrc.json")).toBe(true);
  });

  test("a formatted file passes the check", () => {
    expect(oxfmtCheck(write("formatted.ts", FORMATTED)).code).toBe(0);
  });

  test("an unformatted file fails the check and is not rewritten", () => {
    const path = write("unformatted.ts", UNFORMATTED);
    expect(oxfmtCheck(path).code).toBe(1);
    expect(readFileSync(path, "utf8")).toBe(UNFORMATTED);
  });
});
