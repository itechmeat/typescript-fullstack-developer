/**
 * Laws and controls for the scripts of the topic `architecture`.
 *
 * Statements:
 *   A1  workspace-check: a workspace that keeps its rules has no finding, also
 *       when every rule is broken inside comments and strings. Each seeded
 *       violation is reported under its own kind, and under no other.
 *   A2  slice-graph: for every set of imports between slices, the printed
 *       edges are exactly those imports; undeclared-use is what is imported
 *       and not allowed, stale-use is what is allowed and not imported, and
 *       slice-cycle is reported exactly when a ring exists.
 *   A3  decision-check: right records have no finding; each seeded fault is
 *       reported under its own kind. With --base the text of an accepted
 *       record may not change and its front matter may.
 *   A4  duplicate-exports: a copy under other names, with other comments and
 *       layout, is the same body; a copy with another operator is not.
 *   A5  scaffold: it writes what --list names and nothing else, the result
 *       passes every structure check, and a folder that is not empty is
 *       refused and stays as it was.
 *
 * Run from a scratch project that has fast-check installed:
 *   cp -r <skill>/tests . && SKILL_ROOT=<skill> bun test tests/architecture-scripts.test.ts
 * Git must be on the PATH.
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

import * as fc from "fast-check";

const SKILL = resolve(process.env["SKILL_ROOT"] ?? join(import.meta.dir, ".."));
const script = (name: string): string => join(SKILL, "scripts/architecture", `${name}.ts`);
/** Each run of a law starts a script: well above the default 5 s. */
const LAW_MS = 60_000;

type Files = Readonly<Record<string, string>>;

let scratch = "";
beforeAll(() => {
  // Inside the project that runs the tests, never in a shared temp folder.
  scratch = mkdtempSync(join(process.cwd(), ".architecture-scripts-"));
});
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

let counter = 0;
function write(dir: string, files: Files): void {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
}
function project(files: Files): string {
  counter += 1;
  const dir = join(scratch, `p${counter}`);
  write(dir, files);
  return dir;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function run(
  name: string,
  args: readonly string[],
): { code: number; json: Record<string, unknown> } {
  const result = spawnSync("bun", [script(name), ...args, "--json"], { encoding: "utf8" });
  if (result.status === 2) throw new Error(`${name} refused the input: ${result.stderr}`);
  const json: unknown = JSON.parse(result.stdout);
  if (!isRecord(json)) throw new Error(`no object in ${result.stdout}`);
  return { code: result.status ?? -1, json };
}

function list(json: Record<string, unknown>, key: string): Record<string, unknown>[] {
  const value = json[key];
  if (!Array.isArray(value)) throw new Error(`no list ${key}`);
  return value.filter(isRecord);
}
const kinds = (json: Record<string, unknown>, key = "findings"): string[] =>
  [...new Set(list(json, key).map((finding) => String(finding["kind"])))].toSorted();

// --- A1 workspace-check -------------------------------------------------------

const RULES = {
  packages: {
    "@x/api": { path: "apps/api", kind: "app", uses: ["@x/contract"] },
    "@x/web": { path: "apps/web", kind: "app", uses: ["@x/contract"] },
    "@x/contract": { path: "packages/contract", kind: "shared", uses: [], external: ["zod"] },
  },
};
const manifest = (name: string, rest: object = {}): string =>
  JSON.stringify({ name, scripts: { test: "bun test" }, ...rest });
const ROOT = {
  name: "x",
  workspaces: { packages: ["apps/*", "packages/*"], catalog: { zod: "4.6.7" } },
};
const CONTRACT = { "@x/contract": "workspace:*" };
const WORKSPACE: Files = {
  "architecture.json": JSON.stringify(RULES),
  "package.json": JSON.stringify(ROOT),
  "tsconfig.json": `{ "files": [], "references": [{ "path": "./apps/api" }, { "path": "./apps/web/tsconfig.json" }, { "path": "./packages/contract" }] }`,
  "apps/api/package.json": manifest("@x/api", {
    dependencies: { ...CONTRACT, zod: "catalog:" },
    devDependencies: { "left-pad": "1.0.0" },
  }),
  "apps/api/src/main.ts": `import { a } from "@x/contract";\nimport { join } from "node:path";\nimport { file } from "bun";\nexport const b = [a, join, file];\n`,
  "apps/api/src/main.test.ts": `import pad from "left-pad";\nimport { b } from "./main.ts";\nexport const c = [pad, b];\n`,
  "apps/web/package.json": manifest("@x/web", {
    scripts: { test: "bun test", build: "vite build" },
    dependencies: CONTRACT,
    devDependencies: { react: "19.3.1", "@types/hast": "3.0.4" },
  }),
  "apps/web/src/main.ts": `import { a } from "@x/contract";\nimport { memo } from "react";\nimport type { Root } from "hast";\nexport const b: [unknown, unknown, Root?] = [a, memo];\n`,
  "packages/contract/package.json": manifest("@x/contract", {
    exports: { ".": "./src/index.ts", "./parts/*": "./src/parts/*.ts" },
    dependencies: { zod: "catalog:" },
  }),
  "packages/contract/src/index.ts": `import * as z from "zod";\nexport const a = z.string();\n`,
};
const rules = (change: object): string =>
  JSON.stringify({ packages: { ...RULES.packages, ...change } });
const NO_REFERENCES = `{ "include": ["."] }`;
const apiManifest = (dependencies: object): string =>
  manifest("@x/api", { dependencies, devDependencies: { "left-pad": "1.0.0" } });

const SEED: Files = {
  "architecture.json": JSON.stringify({
    ...RULES,
    developmentPrograms: [{ path: "apps/api/src/seed.ts", reason: "Fills a database by hand." }],
  }),
  "apps/api/src/seed.ts": `import pad from "left-pad";\nexport const s = pad;\n`,
};

const VIOLATIONS: readonly (readonly [kind: string, files: Files])[] = [
  [
    "unlisted-package",
    { "packages/extra/package.json": manifest("@x/extra"), "tsconfig.json": NO_REFERENCES },
  ],
  [
    "stale-package",
    {
      "architecture.json": rules({
        "@x/gone": { path: "packages/gone", kind: "shared", uses: [] },
      }),
    },
  ],
  [
    "app-used",
    {
      "architecture.json": rules({
        "@x/web": { path: "apps/web", kind: "app", uses: ["@x/contract", "@x/api"] },
      }),
      "apps/web/package.json": manifest("@x/web", {
        scripts: { test: "t", build: "b" },
        dependencies: { ...CONTRACT, "@x/api": "workspace:*" },
        devDependencies: { react: "19.3.1", "@types/hast": "3.0.4" },
      }),
    },
  ],
  [
    "package-cycle",
    {
      "architecture.json": rules({
        "@x/contract": { path: "packages/contract", kind: "shared", uses: ["@x/base"] },
        "@x/base": { path: "packages/base", kind: "shared", uses: ["@x/contract"] },
      }),
      "tsconfig.json": NO_REFERENCES,
      "packages/base/package.json": manifest("@x/base", { dependencies: CONTRACT }),
      "packages/contract/package.json": manifest("@x/contract", {
        exports: { ".": "./src/index.ts" },
        dependencies: { zod: "catalog:", "@x/base": "workspace:*" },
      }),
    },
  ],
  [
    "forbidden-edge",
    { "architecture.json": rules({ "@x/web": { path: "apps/web", kind: "app", uses: [] } }) },
  ],
  [
    // Named in the manifest and imported nowhere.
    "forbidden-edge",
    {
      "architecture.json": rules({ "@x/web": { path: "apps/web", kind: "app", uses: [] } }),
      "apps/web/src/main.ts": "export const b = 1;\n",
    },
  ],
  [
    "stale-use",
    {
      "architecture.json": rules({
        "@x/web": { path: "apps/web", kind: "app", uses: ["@x/contract", "@x/base"] },
        "@x/base": { path: "packages/base", kind: "shared", uses: [] },
      }),
      "tsconfig.json": NO_REFERENCES,
      "packages/base/package.json": manifest("@x/base"),
    },
  ],
  [
    "not-workspace",
    { "apps/api/package.json": apiManifest({ "@x/contract": "1.0.0", zod: "catalog:" }) },
  ],
  ["not-in-catalog", { "apps/api/package.json": apiManifest({ ...CONTRACT, zod: "4.0.0" }) }],
  [
    "stale-catalog",
    {
      "package.json": JSON.stringify({
        ...ROOT,
        workspaces: { ...ROOT.workspaces, catalog: { zod: "4.6.7", hono: "5.0.4" } },
      }),
    },
  ],
  [
    "external",
    {
      "packages/contract/package.json": manifest("@x/contract", {
        exports: { ".": "./src/index.ts" },
        dependencies: { zod: "catalog:", hono: "5.0.4" },
      }),
    },
  ],
  [
    "no-test-script",
    {
      "packages/contract/package.json": manifest("@x/contract", {
        scripts: {},
        exports: { ".": "./src/index.ts" },
        dependencies: { zod: "catalog:" },
      }),
    },
  ],
  [
    "not-type-checked",
    {
      "tsconfig.json": `{ "files": [], "references": [{ "path": "./apps/api" }, { "path": "./apps/web" }] }`,
    },
  ],
  [
    "undeclared-import",
    { "apps/api/src/more.ts": `import { x } from "hono/client";\nexport const y = x;\n` },
  ],
  [
    // The slash after a template is a division, not the start of a regular expression.
    "undeclared-import",
    { "apps/api/src/more.ts": 'export const y = [`4` / 2, import("hono/client")];\n' },
  ],
  [
    "dev-only-import",
    { "apps/api/src/more.ts": `import pad from "left-pad";\nexport const y = pad;\n` },
  ],
  [
    // A declared program may use a devDependency; what runs in production may not use the program.
    "dev-only-import",
    { ...SEED, "apps/api/src/more.ts": `export { s } from "./seed.ts";\n` },
  ],
  ["stale-program", { ...SEED, "apps/api/src/seed.ts": "export const s = 1;\n" }],
  ["deep-import", { "apps/api/src/more.ts": `export { a } from "@x/contract/src/index.ts";\n` }],
  [
    "leaves-package",
    { "apps/api/src/more.ts": `export { a } from "../../../packages/contract/src/index.ts";\n` },
  ],
];

/** Text that breaks a rule only for a reader that takes comments and strings for code. */
const noise = fc
  .tuple(
    fc.constantFrom("hono", "left-pad", "@x/web", "@x/contract/src/index.ts", "../../../x.ts"),
    fc.constantFrom<(line: string) => string>(
      (line) => `// ${line}`,
      (line) => `/* ${line}\n${line} */`,
      (line) => `export const n = \`\${1}\n${line}\`;`,
      (line) => `export const n = '${line.replaceAll("'", '"')}';`,
      (line) => `export const n = /["'\`]/; // ${line}`,
      (line) => `export const n = \`4\` / 2; // ${line} /`,
    ),
  )
  .map(([path, wrap]) => wrap(`import { q } from "${path}";`));

/** Every line of noise declares its own name. */
const numbered = (lines: readonly string[]): string =>
  lines.map((line, index) => `${line.replace("const n ", `const n${index} `)}\n`).join("");

describe("A1: workspace-check", () => {
  test(
    "a workspace that keeps its rules has no finding, whatever comments and strings say",
    async () => {
      await fc.assert(
        fc.property(fc.array(noise, { maxLength: 6 }), (lines) => {
          const root = project({
            ...WORKSPACE,
            "apps/api/src/noise.ts": `${numbered(lines)}export const end = 1;\n`,
          });
          const { code, json } = run("workspace-check", ["--root", root]);
          expect(list(json, "findings")).toEqual([]);
          expect(code).toBe(0);
        }),
        { numRuns: 25 },
      );
    },
    LAW_MS,
  );

  test.each(VIOLATIONS)("%s is reported, and nothing else", (kind, files) => {
    const root = project({ ...WORKSPACE, ...files });
    const { code, json } = run("workspace-check", ["--root", root]);
    expect(kinds(json)).toEqual([kind]);
    expect(code).toBe(1);
  });

  test("a declared development program may use a devDependency", () => {
    const root = project({ ...WORKSPACE, ...SEED });
    expect(run("workspace-check", ["--root", root])).toMatchObject({
      code: 0,
      json: { findings: [] },
    });
  });

  test("a path that a pattern of the exports names is no deep import", () => {
    const root = project({
      ...WORKSPACE,
      "apps/api/src/more.ts": `export { p } from "@x/contract/parts/one";\n`,
    });
    expect(run("workspace-check", ["--root", root]).code).toBe(0);
  });

  test("an unknown key of architecture.json is an input error, not a rule that is ignored", () => {
    const root = project({
      ...WORKSPACE,
      "architecture.json": JSON.stringify({ ...RULES, package: {} }),
    });
    expect(() => run("workspace-check", ["--root", root])).toThrow('unknown key "package"');
  });
});

// --- A2 slice-graph -----------------------------------------------------------

const SLICES = ["a", "b", "c", "d"] as const;
type Pair = `${(typeof SLICES)[number]} ${(typeof SLICES)[number]}`;
const PAIRS: readonly Pair[] = SLICES.flatMap((from) =>
  SLICES.filter((to) => to !== from).map((to): Pair => `${from} ${to}`),
);

const usesOf = (pairs: readonly Pair[]): Record<string, string[]> =>
  Object.fromEntries(
    SLICES.map((from) => [
      from,
      pairs.filter((pair) => pair.startsWith(from)).map((pair) => pair.slice(2)),
    ]),
  );

/** The simple reference: take away slices that use nothing until none can be taken. */
function hasRing(pairs: readonly Pair[]): boolean {
  let left: readonly string[] = SLICES;
  for (;;) {
    const current = left;
    const next = current.filter((from) =>
      pairs.some((pair) => pair.startsWith(from) && current.includes(pair.slice(2))),
    );
    if (next.length === current.length) return current.length > 0;
    left = next;
  }
}

function slices(imports: readonly Pair[], allowed: readonly Pair[]): string {
  const files: Record<string, string> = {
    "architecture.json": JSON.stringify({
      ...RULES,
      slices: [{ root: "src/features", uses: usesOf(allowed) }],
    }),
    "package.json": `{ "name": "x", "imports": { "#features/*": "./src/features/*" } }`,
  };
  for (const slice of SLICES) {
    files[`src/features/${slice}/index.ts`] = `export const ${slice} = 1;\n`;
    // Tests may import anything.
    files[`src/features/${slice}/all.test.ts`] = SLICES.map(
      (other) => `import "../${other}/index.ts";\n`,
    ).join("");
  }
  for (const [index, pair] of imports.entries()) {
    const [from = "", to = ""] = pair.split(" ");
    const path = index % 2 === 0 ? `../../${to}/index.ts` : `#features/${to}/index.ts`;
    // What a comment says is no import.
    files[`src/features/${from}/adapters/${to}.ts`] =
      `// import "../../z/index.ts";\nimport { ${to} } from "${path}";\nexport const x = ${to};\n`;
  }
  return project(files);
}

describe("A2: slice-graph", () => {
  test(
    "the graph, the findings and the rings are those of the imports",
    async () => {
      await fc.assert(
        fc.property(fc.subarray([...PAIRS]), fc.subarray([...PAIRS]), (imports, allowed) => {
          const { code, json } = run("slice-graph", ["--root", slices(imports, allowed)]);
          const edges = list(json, "roots").flatMap((root) => list(root, "edges"));
          expect(
            edges.map((edge) => `${String(edge["from"])} ${String(edge["to"])}`).toSorted(),
          ).toEqual(imports.toSorted());
          const count = (kind: string): number =>
            list(json, "findings").filter((finding) => finding["kind"] === kind).length;
          expect(count("undeclared-use")).toBe(imports.filter((p) => !allowed.includes(p)).length);
          expect(count("stale-use")).toBe(allowed.filter((p) => !imports.includes(p)).length);
          expect(count("slice-cycle") > 0).toBe(hasRing(imports));
          expect(code).toBe(list(json, "findings").length > 0 ? 1 : 0);
        }),
        {
          numRuns: 40,
          examples: [
            [
              ["a b", "b a"],
              ["a b", "b a"],
            ],
            [["a b"], ["a b"]],
          ],
        },
      );
    },
    LAW_MS,
  );

  test("a slice nobody listed, a listed slice without a folder and a loose file are reported", () => {
    const root = slices([], []);
    write(root, {
      "src/features/e/index.ts": "export const e = 1;\n",
      "src/features/util.ts": "export const u = 1;\n",
    });
    rmSync(join(root, "src/features/d"), { recursive: true });
    const { json } = run("slice-graph", ["--root", root]);
    expect(kinds(json)).toEqual(["loose-file", "stale-slice", "unlisted-slice"]);
  });
});

// --- A3 decision-check --------------------------------------------------------

const record = (head: Files, body = ""): string =>
  `---\n${Object.entries({
    status: "accepted",
    date: "2026-01-02",
    check: "bun run rule",
    ...head,
  })
    .filter(([, value]) => value !== "")
    .map(([key, value]) => `${key}: ${value}\n`)
    .join(
      "",
    )}---\n\n# Title\n\n## Context\n\nA fact.${body}\n\n## Decision\n\nWe do X.\n\n## Consequences\n\n- Y.\n`;

const RECORDS: Files = {
  "architecture.json": JSON.stringify({ ...RULES, decisions: "docs/decisions", gate: "verify" }),
  "package.json": JSON.stringify({
    name: "x",
    scripts: {
      rule: "bun rule.ts",
      group: "bun run --silent rule && bun test",
      verify: "bun run --filter '*' packaged && bun run --filter api packaged && bun run group",
      lonely: "bun lonely.ts",
      packaged: "bun packaged.ts",
      api: "bun api.ts",
    },
  }),
  ".oxlintrc.json": `{ "rules": { "a/on": "error", "a/off": "off", "a/tuned": ["error", { "max": 1 }] } }`,
  "tests/one.test.ts": "export {};\n",
  "docs/decisions/README.md": "Not a record.\n",
  "docs/decisions/0001-first.md": record({
    status: "superseded",
    "superseded-by": "0002",
    check: "",
  }),
  "docs/decisions/0002-second.md": record({ supersedes: "0001" }),
  "docs/decisions/0003-third.md": record({ check: "tests/one.test.ts, lint a/on, lint a/tuned" }),
  "docs/decisions/0004-fourth.md": record({ check: "none: it is a matter of taste" }),
  "docs/decisions/0005-fifth.md": record({ status: "proposed", check: "bun run later" }),
};
const third = (text: string): Files => ({ "docs/decisions/0003-third.md": text });

const FAULTS: readonly (readonly [kind: string, what: string, files: Files])[] = [
  ["bad-name", "a name without a number", { "docs/decisions/notes.md": record({}) }],
  ["duplicate-number", "a number used twice", { "docs/decisions/0003-zebra.md": record({}) }],
  ["bad-field", "no front matter", third("# Title\n")],
  ["bad-field", "a misspelt field", third(record({ superseeds: "0001" }))],
  ["bad-status", "a status nobody knows", third(record({ status: "done" }))],
  ["bad-date", "a day that does not exist", third(record({ date: "2026-02-30" }))],
  ["no-title", "no title", third(record({}).replace("# Title\n", ""))],
  ["no-section", "an empty section", third(record({}).replace("We do X.", ""))],
  ["no-check", "accepted without a check", third(record({ check: "" }))],
  ["no-check", "none without a reason", third(record({ check: "none" }))],
  ["missing-check", "a script that is gone", third(record({ check: "bun run gone" }))],
  ["missing-check", "a file that is gone", third(record({ check: "tests/gone.test.ts" }))],
  ["missing-check", "a rule that is off", third(record({ check: "lint a/off" }))],
  ["unwired-check", "a script outside the gate", third(record({ check: "bun run lonely" }))],
  [
    "unwired-check",
    "a root script whose name the gate runs only in the packages",
    third(record({ check: "bun run packaged" })),
  ],
  [
    "unwired-check",
    "a root script with the name of a filter",
    third(record({ check: "bun run api" })),
  ],
  ["broken-link", "a link that is not returned", third(record({ supersedes: "0004" }))],
  ["broken-link", "superseded by nothing", third(record({ status: "superseded" }))],
  ["broken-link", "a record that does not exist", third(record({ supersedes: "0009" }))],
];

function git(cwd: string, ...args: readonly string[]): void {
  const identity = ["-c", "user.name=test", "-c", "user.email=test@example.invalid"];
  const ran = spawnSync("git", [...identity, "-c", "commit.gpgsign=false", ...args], {
    cwd,
    encoding: "utf8",
  });
  if (ran.status !== 0) throw new Error(`git ${args.join(" ")}: ${ran.stderr}`);
}

describe("A3: decision-check", () => {
  test("right records have no finding", () => {
    const { code, json } = run("decision-check", ["--root", project(RECORDS)]);
    expect(list(json, "findings")).toEqual([]);
    expect(code).toBe(0);
  });

  test.each(FAULTS)("%s: %s", (kind, _what, files) => {
    const { code, json } = run("decision-check", ["--root", project({ ...RECORDS, ...files })]);
    expect(kinds(json)).toEqual([kind]);
    expect(code).toBe(1);
  });

  test("--base takes one commit: an option and a negated ref are input errors", () => {
    const root = project(RECORDS);
    git(root, "init", "-q");
    git(root, "add", ".");
    git(root, "commit", "-qm", "records");
    for (const base of ["-a", "^HEAD"]) {
      expect(() => run("decision-check", ["--root", root, "--base", base])).toThrow(
        `${base} is not a commit of this repository`,
      );
    }
  });

  test("an accepted text stays; the front matter and the text of a proposal may change", () => {
    const root = project(RECORDS);
    git(root, "init", "-q");
    git(root, "add", ".");
    git(root, "commit", "-qm", "records");
    const check = (): string[] =>
      kinds(run("decision-check", ["--root", root, "--base", "HEAD"]).json);
    expect(check()).toEqual([]);

    write(root, {
      "docs/decisions/0004-fourth.md": record({
        status: "superseded",
        "superseded-by": "0006",
        check: "",
      }),
      "docs/decisions/0005-fifth.md": record({ status: "proposed" }, " Another."),
      "docs/decisions/0006-sixth.md": record({ supersedes: "0004" }),
    });
    expect(check()).toEqual([]);

    write(root, third(record({}, " Another.")));
    expect(check()).toEqual(["rewritten"]);
    rmSync(join(root, "docs/decisions/0003-third.md"));
    expect(check()).toEqual(["deleted"]);
  });

  test("a base that is no commit is an input error", () => {
    const root = project(RECORDS);
    git(root, "init", "-q");
    expect(() => run("decision-check", ["--root", root, "--base", "nowhere"])).toThrow(
      "not a commit",
    );
  });
});

// --- A4 duplicate-exports -----------------------------------------------------

/** One helper; the holes are its names, a comment, the layout and one operator. */
const helper = (
  [name = "", value = "", step = ""]: readonly string[],
  comment = "",
  gap = "",
  op = "+",
): string =>
  `export function ${name}(${value}: readonly number[], limit = 10): number {\n` +
  `${comment}  let ${step} = 0;${gap}\n` +
  `  for (const one of ${value}) if (one < limit) ${step} = ${step} ${op} one;\n` +
  `  return Math.round(${step}) / 100;\n}\n`;
const names = fc.uniqueArray(
  fc.constantFrom("sum", "total", "xs", "values", "acc", "result", "$rest"),
  { minLength: 3, maxLength: 3 },
);
const comments = fc.constantFrom("", "  // the } of a comment\n", "  /* limit */\n");
const gaps = fc.constantFrom("", "\n", " // why");

const twoFiles = (first: string, second: string, extra: object = {}): string =>
  project({
    "architecture.json": JSON.stringify({ ...RULES, ...extra }),
    "apps/api/src/one.ts": `${first}export const after = 1;\n`,
    "apps/web/src/two.ts": `import { q } from "./q.ts";\n\n${second}export const next = q;\n`,
    "packages/contract/src/index.ts": "export const a = 1;\n",
  });

describe("A4: duplicate-exports", () => {
  test(
    "a renamed copy is the same body, a copy with another operator is not",
    async () => {
      await fc.assert(
        fc.property(names, names, comments, gaps, (one, two, comment, gap) => {
          const first = helper(one);
          const copy = run("duplicate-exports", [
            "--root",
            twoFiles(first, helper(two, comment, gap)),
          ]);
          expect(kinds(copy.json, "errors")).toEqual(["same-body"]);
          expect(copy.code).toBe(1);
          const other = run("duplicate-exports", [
            "--root",
            twoFiles(first, helper(two, comment, gap, "-")),
          ]);
          expect(list(other.json, "errors")).toEqual([]);
          expect(other.code).toBe(0);
        }),
        { numRuns: 20 },
      );
    },
    LAW_MS,
  );

  test("two functions that call different functions are different", () => {
    const wrap = (inner: string): string =>
      `export function send(body: string): Promise<unknown> {\n  return ${inner}(body, { retries: 3, waitBeforeTheNextTryMs: 1000, quiet: true, priority: 'high', channel: 'default' });\n}\n`;
    const { json } = run("duplicate-exports", ["--root", twoFiles(wrap("mail"), wrap("push"))]);
    expect(list(json, "errors")).toEqual([]);
  });

  const first = helper(["sum", "xs", "acc"]);
  const other =
    "export function sum(): string {\n  return 'something else that is long enough to be compared by the script';\n}\n";

  test("one name with two bodies is a candidate and an error only with --strict", () => {
    const root = twoFiles(first, other);
    const loose = run("duplicate-exports", ["--root", root]);
    expect(kinds(loose.json, "candidates")).toEqual(["same-name"]);
    expect(loose.code).toBe(0);
    expect(run("duplicate-exports", ["--root", root, "--strict"]).code).toBe(1);
  });

  test("an allowed duplicate passes, and an entry that matches nothing is an error", () => {
    const duplicates = { allow: [{ name: "sum", reason: "Two contexts, two meanings of a sum" }] };
    const both = twoFiles(first, first, { duplicates });
    expect(run("duplicate-exports", ["--root", both, "--strict"]).code).toBe(0);
    const stale = run("duplicate-exports", ["--root", twoFiles(first, "", { duplicates })]);
    expect(kinds(stale.json, "errors")).toEqual(["stale-allow"]);
  });
});

// --- A5 scaffold --------------------------------------------------------------

const bun = (args: readonly string[], cwd = scratch): { code: number | null; out: string } => {
  const ran = spawnSync("bun", args, { cwd, encoding: "utf8" });
  return { code: ran.status, out: ran.stdout };
};
const tree = (dir: string): string[] =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)))
    .toSorted();

describe("A5: scaffold", () => {
  test("it writes the listed files, and they pass every structure check", () => {
    const listed = bun([script("scaffold"), "--list"]);
    expect(listed.code).toBe(0);
    const out = join(scratch, "made");
    expect(bun([script("scaffold"), "--out", out, "--name", "shop"]).code).toBe(0);
    expect(tree(out)).toEqual(
      listed.out
        .trim()
        .split("\n")
        .map((line) => line.split("  <-  ")[0] ?? "")
        .toSorted(),
    );
    const oldScope = tree(out).filter((file) =>
      readFileSync(join(out, file), "utf8").includes("@app/"),
    );
    expect(oldScope).toEqual([]);
    expect(bun(["run", "verify:structure"], out).code).toBe(0);
  });

  test("a folder that is not empty is refused and stays as it was", () => {
    const out = project({ "mine.txt": "mine" });
    expect(bun([script("scaffold"), "--out", out]).code).toBe(2);
    expect(tree(out)).toEqual(["mine.txt"]);
  });

  test("a bad name is refused before anything is written", () => {
    const out = join(scratch, "bad-name");
    expect(bun([script("scaffold"), "--out", out, "--name", "Shop/x"]).code).toBe(2);
    expect(() => readdirSync(out)).toThrow();
  });
});
