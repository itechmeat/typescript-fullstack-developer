/**
 * Laws for the arguments of the scanners: one table over the scripts that
 * read a project, and one project with a fault for each of them.
 *
 * Statements:
 *   G1  the project given as a path, as --root and by standing in it gives
 *       the same output, the same diagnostics and the same exit code, and the
 *       fault is in it.
 *   G2  two project folders, or a folder next to --root, are an input error,
 *       and so is a file in the place of the folder.
 *   G3  a script that takes paths reads them, its default paths and the files
 *       of its options from the folder of --root, wherever that stands.
 *   G4  a script of the same reader that takes no project folder refuses a path.
 *
 * Run from a scratch project:
 *   cp -r <skill>/tests . && SKILL_ROOT=<skill> bun test tests/cases-arguments.test.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const SKILL = resolve(process.env["SKILL_ROOT"] ?? join(import.meta.dir, ".."));

/** One project folder: `<dir>` or `--root <dir>`. With what its output names, and more arguments. */
const FOLDER: readonly (readonly [script: string, fault: string, more?: readonly string[]])[] = [
  ["architecture/decision-check.ts", "no-title"],
  ["architecture/duplicate-exports.ts", "totalOf", ["--strict"]],
  ["architecture/slice-graph.ts", "undeclared-use"],
  ["architecture/workspace-check.ts", "unlisted-package"],
  ["auth/auth-audit.ts", "bearer-without-signature"],
  ["bun/audit-project.ts", "package.json", ["--strict"]],
  ["bun/builtin-scan.ts", "dotenv"],
  ["database/db-scan.ts", "src/db.ts", ["--strict"]],
  ["hono/hono-audit.ts", "src/auth.ts", ["--strict"]],
  ["lint-format/lint-setup-audit.ts", "config-missing"],
  ["observability/log-scan.ts", "src/db.ts", ["--strict"]],
  ["routing/route-audit.ts", "src/router.tsx", ["--strict"]],
  ["routing/route-tree-check.ts", "missing"],
  ["shadcn-base-ui/upgrade-check.ts", "newest 9.0.0"],
  ["vite/vite-audit.ts", "package.json", ["--strict"]],
  ["vitest/vitest-audit.ts", "package.json", ["--strict"]],
];

/** Files and folders: `[paths...]`, read from the folder of `--root`. */
const PATHS: readonly (readonly [script: string, fault: string, file: string])[] = [
  ["css/baseline-check.ts", "src/page.css", "src/page.css"],
  ["css/css-audit.ts", "src/page.css", "src/page.css"],
  ["typescript/escape-hatch-scan.ts", "any", "src/db.ts"],
  ["vitest/test-smells.ts", "src/a.test.ts", "src/a.test.ts"],
  ["zod/border-scan.ts", "src/db.ts", "src/db.ts"],
  ["zod/legacy-scan.ts", "src/db.ts", "src/db.ts"],
];

const same = `(rows: readonly { price: number; count: number }[]) => {
  let sum = 0;
  for (const row of rows) sum += row.price * row.count;
  if (sum < 0) throw new RangeError("the sum of the rows is below zero");
  return Math.round(sum * 100) / 100;
}`;

const PROJECT: Readonly<Record<string, string>> = {
  "package.json": JSON.stringify({
    name: "app",
    workspaces: ["packages/*"],
    scripts: { test: "bun test", build: "vite build" },
    dependencies: {
      "@base-ui/react": "1.0.0",
      "@tanstack/react-router": "^1.0.0",
      "better-auth": "^1.0.0",
      dotenv: "^16.0.0",
      hono: "^4.0.0",
      zod: "^4.0.0",
    },
    devDependencies: { vite: "^5.0.0", vitest: "^2.0.0" },
  }),
  "node_modules/@base-ui/react/package.json": '{ "name": "@base-ui/react", "version": "1.0.0" }',
  "packages/one/package.json": '{ "name": "one", "version": "1.0.0" }',
  "packages/two/package.json": '{ "name": "two", "version": "1.0.0" }',
  "packages/one/src/index.ts": `export const totalOf = ${same};\n`,
  "packages/one/src/copy.ts": `export const totalOf = ${same};\n`,
  "architecture.json": JSON.stringify({
    packages: { one: { path: "packages/one", kind: "shared", uses: [], external: [] } },
    slices: [{ root: "src/features", uses: { a: [], b: [] } }],
    decisions: "docs/decisions",
    gate: "test",
  }),
  "docs/decisions/0001-one.md": "---\nstatus: proposed\ndate: 2026-01-01\n---\n",
  "src/features/a/index.ts": 'export { b } from "../b/index.ts";\n',
  "src/features/b/index.ts": "export const b = 1;\n",
  "src/auth.ts": `import { bearer } from "better-auth/plugins";
import { Hono } from "hono";
import { cors } from "hono/cors";
export const plugin = bearer();
export const app = new Hono().use(cors({ origin: (origin) => origin, credentials: true }));
`,
  "src/db.ts": `import { sql } from "drizzle-orm";
import { z } from "zod";
export const User = z.object({ email: z.string().email() }).strict();
export const read = (text: string, id: string) => {
  try {
    return db.execute(sql.raw(\`select * from users where id = \${id}\`));
  } catch (error) {
    console.log(error);
  }
  return JSON.parse(text) as any;
};
`,
  "src/router.tsx": `import { createRouter, Link } from "@tanstack/react-router";
export const router = createRouter({});
export const Go = ({ id }: { id: string }) => <Link to={\`/users/\${id}\`}>Go</Link>;
`,
  "src/routes/index.tsx": 'export const Route = createFileRoute("/")({});\n',
  "src/routes/new.tsx": 'export const Route = createFileRoute("/new")({});\n',
  "src/routeTree.gen.ts": `import { Route as IndexRouteImport } from './routes/index'
interface FileRoutesByPath {
  '/': { id: '/'; path: '/'; fullPath: '/'; preLoaderRoute: typeof IndexRouteImport }
}
`,
  "src/page.css": "a { color: #f00 !important; outline: none; anchor-name: --a; }\n",
  "src/a.test.ts": 'import { test } from "vitest";\ntest.only("a", () => {});\n',
};

/** Answers for the one script that asks the network. */
const NETWORK = `globalThis.fetch = async (url) =>
  new Response(String(url).includes("registry") ? '{ "version": "9.0.0" }' : "");\n`;

let scratch = "";
let root = "";
beforeAll(() => {
  scratch = mkdtempSync(join(process.cwd(), ".cases-arguments-"));
  root = join(scratch, "project");
  for (const [name, text] of Object.entries(PROJECT)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), text);
  }
  mkdirSync(join(scratch, "other"));
  writeFileSync(join(scratch, "network.ts"), NETWORK);
});
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

function run(script: string, cwd: string, args: readonly string[]) {
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    ["--preload", join(scratch, "network.ts"), join(SKILL, "scripts", script), ...args],
    { cwd, encoding: "utf8", timeout: 30_000 },
  );
  return { code: status, out: stdout, err: stderr };
}

/** An input error that says why, and no result beside it. */
function refused({ code, out, err }: ReturnType<typeof run>, reason: string): void {
  expect(err).toContain(reason);
  expect({ code, out }).toEqual({ code: 2, out: "" });
}

describe("G1: the three ways to name a project", () => {
  test.each([...FOLDER])("%s finds %s", (script, fault, more = []) => {
    const inside = run(script, root, more);
    expect(inside.code).toBe(1);
    expect(inside.out).toContain(fault);
    expect(run(script, scratch, ["project", ...more])).toEqual(inside);
    expect(run(script, scratch, [...more, "--root", "project"])).toEqual(inside);
  });

  test.each([...PATHS])("%s finds %s", (script, fault) => {
    // A path given from outside is shown from there: compared is the project it is asked for.
    const inside = run(script, root, ["."]);
    expect(inside.out).toContain(fault);
    expect(run(script, scratch, [".", "--root", "project"])).toEqual(inside);
    const outside = run(script, scratch, ["project"]);
    expect({ ...outside, out: outside.out.replaceAll("project/", "") }).toEqual(inside);
  });
});

describe("G2: one project", () => {
  test.each([...FOLDER])("%s refuses a second one", (script) => {
    for (const args of [
      ["project", "other"],
      ["project", "--root", "project"],
      ["--root", "project", "project"],
    ])
      refused(run(script, scratch, args), "one project folder");
    refused(run(script, root, ["package.json"]), "package.json is a file: give the project folder");
    expect(run(script, scratch, ["missing"])).toMatchObject({ code: 2, out: "" });
  });

  test.each([...PATHS])("%s refuses a second one", (script) => {
    for (const [args, reason] of [
      [["--root", "project", "--root", "other"], "--root is given twice"],
      [["--root", "project/package.json"], "is not a folder"],
      [["--root", "missing"], "is not a folder"],
      [["--root"], "--root needs a folder"],
    ] as const)
      refused(run(script, scratch, args), reason);
  });
});

describe("G3: everything counts from the folder of --root", () => {
  test.each([...PATHS])("%s", (script, fault, file) => {
    for (const args of [[], [file], ["src"], ["--json"]]) {
      const inside = run(script, root, args);
      expect(inside.out).toContain(fault);
      expect(run(script, scratch, ["--root", "project", ...args])).toEqual(inside);
      expect(run(script, scratch, [...args, "--root", "project"])).toEqual(inside);
    }
  });

  test("the baseline of escape-hatch-scan", () => {
    const script = "typescript/escape-hatch-scan.ts";
    const args = ["src", "--baseline", "hatches.json"];
    expect(run(script, scratch, [...args, "--update", "--root", "project"]).code).toBe(0);
    expect(existsSync(join(scratch, "hatches.json"))).toBe(false);
    expect(readFileSync(join(root, "hatches.json"), "utf8")).toContain('"any"');
    expect(run(script, scratch, ["--root", "project", ...args])).toEqual(run(script, root, args));
    // The name of an option is no file name.
    expect(run(script, scratch, ["--baseline", "--root", "project", "--update"]).code).toBe(2);
    expect(existsSync(join(root, "--root"))).toBe(false);
  });
});

test("G4: scaffold takes no project folder", () => {
  expect(run("architecture/slice-graph.ts", scratch, ["project"])).toMatchObject({ code: 1 });
  expect(run("architecture/scaffold.ts", scratch, ["project"])).toMatchObject({ code: 2 });
});
