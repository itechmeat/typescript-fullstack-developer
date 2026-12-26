/**
 * Laws of scripts/bun/. Each row is a project and what must be printed for it;
 * a violation stands next to correct code that looks like it.
 *
 *   A1  audit-project: a rule reports the violation however a real project
 *       writes it, and is silent on the correct look-alike.
 *   A3  audit-project: a project of another package manager is judged by its use
 *       of Bun alone; with pnpm, an install by Bun and a root script that calls
 *       itself through every package are errors wherever they stand.
 *   A2  audit-project: a file that cannot be parsed exits 2, one that is not
 *       judged is named as not read, and a byte order mark is no fault.
 *   B1  builtin-scan: imports and dependencies are found by the package that
 *       is installed; text that only resembles an import is not one.
 *   E1  env-files: the keys, the winner and the warning are those of Bun.
 *
 * Run from a scratch project that has fast-check installed:
 *   cp -r <skill>/tests . && SKILL_ROOT=<skill> bun test tests
 */

import { afterAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

const SKILL = resolve(process.env["SKILL_ROOT"] ?? join(import.meta.dir, ".."));
const HOME = mkdtempSync(join(tmpdir(), "cases-bun-"));
afterAll(() => rmSync(HOME, { recursive: true, force: true }));

type Files = Readonly<Record<string, string>>;

function run(script: string, files: Files, args: readonly string[], env: Files = {}) {
  const root = mkdtempSync(join(HOME, "p-"));
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), text);
  }
  const { NODE_ENV: _, ...shell } = process.env;
  const result = spawnSync(
    process.execPath,
    [join(SKILL, "scripts/bun", script), "--root", root, ...args],
    { cwd: HOME, encoding: "utf8", env: { ...shell, ...env } },
  );
  return { code: result.status, out: result.stdout, err: result.stderr };
}

const NONE: readonly string[] = [];
const json = (value: unknown): string => JSON.stringify(value);
const TYPES = { devDependencies: { "@types/bun": "^1.5.0" } };
const pkg = (scripts: Files, more: object = {}): Files => ({
  "package.json": json({ ...TYPES, scripts, ...more }),
});
const CLEAN: Files = {
  ...pkg({}),
  "bun.lock": "{}",
  ".bun-version": "1.5.0\n",
  "tsconfig.json": json({ compilerOptions: { types: ["bun"] } }),
  "bunfig.toml":
    '[install]\nauto = "disable"\nminimumReleaseAge = "3d"\nlinker = "isolated"\n[test]\npathIgnorePatterns = ["**/dist/**"]\n',
};
const steps = (text: string): Files => ({
  ".github/workflows/ci.yml": `on: push\njobs:\n  a:\n    steps:\n${text}`,
});
const step = (command: string): Files => steps(`      - run: ${command}\n`);
const docker = (text: string, name = "Dockerfile"): Files => ({ [name]: text });
const image = (text: string): Files => docker(`FROM oven/bun:1.5.0-slim\nUSER bun\n${text}\n`);
const bunfig = (age: string): Files => ({
  "bunfig.toml": `[install]\nauto = "disable"\nlinker = "hoisted"\nminimumReleaseAge = ${age}\n`,
});
const FULL = { "bun-version": "1.5.0" };
const setup = (inputs?: object): string =>
  `      - uses: oven-sh/setup-bun@v2\n${inputs === undefined ? "" : `        with: ${json(inputs)}\n`}`;
const workspace = (files: Files): Files => ({
  ...pkg({}, { workspaces: ["packages/*", "!packages/old"] }),
  "packages/a/package.json": '{ "name": "a" }',
  ...files,
});
const catalog = (version: string): Files => ({
  "package.json": json({
    devDependencies: { "@types/bun": "catalog:" },
    workspaces: { packages: [], catalog: { "@types/bun": version } },
  }),
});
const array = (first: object, last: object): Files => ({
  "tsconfig.json": json({ extends: ["./a.json", "./b.json"] }),
  "a.json": json({ compilerOptions: first }),
  "b.json": json({ compilerOptions: last }),
});

/** Rule: [files that break it, files that do not]. The files are laid over CLEAN. */
const RULES: Readonly<Record<string, readonly [readonly Files[], readonly Files[]]>> = {
  BUN003: [[workspace({ "packages/a/package-lock.json": "{}" })], [workspace({})]],
  BUN010: [
    [{ "package.json": "{}" }],
    [
      { "package.json": json({ dependencies: { "@types/bun": "^1.5.0" } }) },
      {
        "package.json": '{ "workspaces": ["packages/*"] }',
        "packages/a/package.json": json(TYPES),
      },
    ],
  ],
  BUN011: [
    [catalog("latest"), { "package.json": json({ dependencies: { "@types/bun": "canary" } }) }],
    [catalog("^1.5.0")],
  ],
  BUN012: [
    [
      pkg({ start: "bun --hot s.ts" }),
      pkg({ dev: "bun --hot s.ts", start: "NODE_ENV=production bun run dev" }),
      workspace({ "packages/a/package.json": '{ "scripts": { "start": "bun --watch s.ts" } }' }),
    ],
    [pkg({ "start:dev": "bun --hot s.ts", start: "bun s.ts" }), pkg({ start: "bun run start" })],
  ],
  BUN013: [
    [
      pkg({ dev: "bunx vite --bun" }),
      pkg({ dev: 'concurrently "bun src/app.ts --watch" "bunx vite"' }),
      pkg({ dev: "bun s.ts", w: "bun run dev --watch" }),
    ],
    [
      pkg({ f: "bun run prettier --check .", t: "bun run tsc --watch" }),
      pkg({ g: "bun scripts/gen.ts -- --check", b: "bun a.ts & tailwindcss --watch" }),
      pkg({ test: "bun test", w: "bun run test --watch", v: "bunx --bun vite --watch" }),
      {
        ...pkg({ b: "bun build.ts --watch" }),
        "build.ts": 'if (process.argv.includes("--watch")) watch();',
      },
    ],
  ],
  BUN022: [
    [array({ types: ["bun"] }, { types: [] }), array({}, { strict: true })],
    [
      array({ types: ["bun"] }, { strict: true }),
      { "tsconfig.json": json({ compilerOptions: { types: ["@types/bun"] } }) },
    ],
  ],
  BUN031: [
    [bunfig("0"), bunfig('"0"'), bunfig("3")],
    [bunfig("259200"), bunfig('"3d"')],
  ],
  BUN035: [[{ ...bunfig('"3d"'), "dist/a.js": "" }], [{ "dist/a.js": "" }]],
  BUN040: [
    [
      step("bun --cwd web install"),
      step("bun install && cd web && bun install --frozen-lockfile"),
      step(">\n          bun\n          install"),
      { ".github/actions/s/action.yml": "runs:\n  steps:\n    - run: bun install\n" },
    ],
    [
      step("|\n          bun install \\\n            --frozen-lockfile"),
      step('echo "run bun install locally"'),
      step("bun install-browsers.ts"),
      steps("      - name: bun install\n        run: bun ci\n"),
      { ...step("bun install"), "bunfig.toml": "[install]\nfrozenLockfile = true\n" },
    ],
  ],
  BUN041: [
    [
      steps(setup({ "bun-version-file": ".bun-version" }) + setup()),
      steps(`${setup()}      - uses: other/a@v1\n        with: { "bun-version": "1.5.0" }\n`),
    ],
    [steps(setup(FULL)), { ...steps(setup()), ...pkg({}, { packageManager: "bun@1.5.0" }) }],
  ],
  BUN042: [
    ["1.x", "^1.5.0", "1.5", "", "latest"].map((version) =>
      steps(setup({ "bun-version": version })),
    ),
    ["1.5.0", "bun-v1.5.0", "${{ matrix.bun }}"].map((version) =>
      steps(setup({ "bun-version": version })),
    ),
  ],
  BUN050: [
    [
      docker("FROM --platform=linux/amd64 oven/bun:latest\nUSER bun\n"),
      docker("FROM docker.io/oven/bun\nUSER bun\n", "docker/Dockerfile"),
      docker("FROM oven/bun\nUSER bun\n", "Containerfile"),
    ],
    [
      docker("ARG BUN_VERSION=1.5.0\nFROM oven/bun:${BUN_VERSION}-slim\nUSER bun\n"),
      docker(`FROM oven/bun@sha256:${"a".repeat(64)}\nUSER bun\n`),
    ],
  ],
  BUN051: [
    [
      image("USER 0:0"),
      docker("FROM oven/bun:1.5.0 AS b\nUSER bun\nRUN bun ci\nFROM oven/bun:1.5.0-slim\n"),
    ],
    [
      docker("FROM oven/bun:1.5.0 AS base\nUSER bun\nFROM base\nCMD bun s.js\n"),
      docker("FROM oven/bun:1.5.0 AS b\nRUN bun ci\nFROM nginx:1.27\nCOPY --from=b /a /b\n"),
    ],
  ],
  BUN052: [
    [
      image("RUN apt-get update && \\\n    # tools\n    bun install"),
      image("RUN <<EOF\nbun install\nEOF"),
      image("RUN --mount=type=cache,target=/c bun install"),
    ],
    [
      image("RUN bun install \\\n  --frozen-lockfile"),
      image("RUN bun install -p"),
      image("RUN bun install -g turbo && bun ci"),
      image("COPY <<EOF /readme\nRUN bun install\nEOF"),
    ],
  ],
  BUN053: [
    [
      image('CMD [ \\\n  "bun", "--hot", "s.ts" ]'),
      { ...pkg({ dev: "bun --hot s.ts" }), ...image('CMD ["bun", "run", "dev"]') },
      image('ENTRYPOINT ["bun"]\nCMD ["--watch", "s.ts"]'),
    ],
    [
      docker("FROM oven/bun:1.5.0 AS dev\nCMD bun --hot s.ts\nFROM oven/bun:1.5.0\nCMD bun s.js\n"),
      docker("FROM oven/bun:1.5.0\nCMD bun --hot s.ts\n", "Dockerfile.dev"),
    ],
  ],
  BUN070: [
    [{ ".bun-version": "latest" }, { ".bun-version": "1" }, { ".bun-version": "" }],
    [{ ".bun-version": "", ...steps(setup(FULL)) }],
  ],
};

const audit = (files: Files) => run("audit-project.ts", { ...CLEAN, ...files }, ["--json"]);

describe("audit-project", () => {
  test("A1 the clean project has no finding", () => {
    expect(JSON.parse(audit({}).out)).toEqual({ findings: [], unread: [] });
  });
  const rows = Object.entries(RULES).flatMap(([rule, [bad, good]]) => [
    ...bad.map((files) => ({ rule, reported: true, files, text: json(files) })),
    ...good.map((files) => ({ rule, reported: false, files, text: json(files) })),
  ]);
  test.concurrent.each(rows)("A1 $rule reported: $reported $text", ({ rule, reported, files }) => {
    expect(audit(files).out.includes(`"rule": "${rule}"`)).toBe(reported);
  });
  test("A4 a script named lint is an error only when its caller gets another job", () => {
    const calls = (lint: string) => audit(pkg({ lint, ci: "bun lint" })).out;
    const place = "is run in place of the built-in";
    for (const lint of ["oxlint --deny-warnings", "bunx eslint ."]) {
      expect(calls(lint)).toContain("BUN014");
      expect(calls(lint)).not.toContain(place);
    }
    for (const lint of ["bun test", "oxlint && bun test"]) expect(calls(lint)).toContain(place);
  });
  test("A3 the choice of another package manager is no finding", () => {
    const pnpm = { packageManager: "pnpm@11.0.0", dependencies: { hono: "5.0.0" } };
    const only = (files: Files) =>
      run("audit-project.ts", { "pnpm-lock.yaml": "", ...files }, NONE);
    const foreign = only({ "package.json": json(pnpm) });
    expect(`${foreign.code} ${foreign.err}`).toMatch(/^2 .*uses Bun/s);
    expect(only({ "package.json": json({ scripts: { a: "tsx a.ts" } }) }).code).toBe(2);
    const both = only({ "package.json": json({ ...pnpm, scripts: { start: "bun a.ts" } }) });
    expect(both.out).not.toMatch(/BUN00[13]/);
    expect(both.out).toContain("not read: the lockfile (pnpm installs this project)");
    const noAge = { "bunfig.toml": '[install]\nauto = "disable"\n' };
    const unnamed = only({ ...pkg({ start: "bun a.ts" }), ...noAge });
    expect(audit(noAge).out).toMatch(/BUN031[^]*BUN034/);
    expect(unnamed.out).not.toMatch(/BUN00[13]|BUN03[14]/);
    expect(only({ ...pkg({ start: "bun a.ts" }), "bun.lock": "{}" }).out).toContain("BUN003");
  });
  const PNPM: Files = { "pnpm-lock.yaml": "", "pnpm-workspace.yaml": "packages: [a]\n" };
  const ofPnpm = (files: Files, more: Files = PNPM) =>
    run("audit-project.ts", { ...pkg({ start: "bun a.ts" }), ...more, ...files }, NONE).out;
  test.concurrent.each([
    ["install", true],
    ["i", true],
    ["ci", true],
    ["add zod", true],
    ["remove zod", true],
    ["uninstall zod", true],
    ["up zod", true],
    ["patch zod", true],
    ["install -g x", false],
    ["install --help", false],
    ["add zod --dry-run", false],
    ["audit", false],
    ["test", false],
    ["run add", false],
  ] as const)("A3 bun %s in a project of pnpm is an install: %p", (call, isInstall) => {
    const command = `echo a && bun ${call}`;
    for (const files of [
      pkg({ setup: command }),
      step(command),
      { Dockerfile: `FROM oven/bun:1.5.0\nRUN ${command}\nUSER bun\n` },
    ]) {
      const out = ofPnpm(files);
      expect(out.includes("BUN005")).toBe(isInstall);
      expect(out).not.toMatch(/BUN040|BUN052/);
      expect(ofPnpm(files, { "bun.lock": "{}" })).not.toContain("BUN005");
    }
  });
  test("A3 the packages and catalogs of pnpm come from its own file", () => {
    const child = (scripts: Record<string, string>) => json({ name: "a", scripts });
    const yaml = "packages: ['p/*', '!p/old']\ncatalog:\n  '@types/bun': latest\n";
    const files = { "pnpm-workspace.yaml": yaml, "p/old/package.json": child({ x: "bun ci" }) };
    const bad = child({ x: "bun ci", start: "bun --hot a.ts" });
    const out = ofPnpm({ "p/a/package.json": bad }, { ...PNPM, ...files });
    expect(out).toMatch(/BUN005 p\/a\/package\.json/);
    expect(out).toContain("BUN012 p/a/package.json");
    expect(out).not.toContain("p/old");
    const types = pkg({ a: "bun a.ts" }, { devDependencies: { "@types/bun": "catalog:" } });
    expect(ofPnpm(types, { ...PNPM, ...files })).toContain("BUN011");
    const only = { "package.json": json({ name: "r" }), "p/a/package.json": bad };
    expect(run("audit-project.ts", { ...PNPM, ...files, ...only }, NONE).code).toBe(1);
    const broken = { ...PNPM, "pnpm-workspace.yaml": "packages: [a", ...pkg({ a: "bun a.ts" }) };
    expect(run("audit-project.ts", broken, NONE).code).toBe(2);
  });
  test("A3 two managers beside each other are named, a choice in a list is read", () => {
    const bun = pkg({ a: "bun a.ts" });
    const locks = { "pnpm-lock.yaml": "", "package-lock.json": "{}" };
    const two = run("audit-project.ts", { ...bun, ...locks }, NONE).out;
    expect(two).toContain("BUN003 package-lock.json");
    expect(two).not.toContain("BUN003 pnpm-lock.yaml");
    const named = pkg({ a: "bun a.ts" }, { packageManager: "pnpm@12.30.1" });
    const both = run("audit-project.ts", { ...named, ...PNPM, "bun.lock": "{}" }, NONE).out;
    expect(both).toContain("BUN003 bun.lock");
    const listed = (...names: string[]) =>
      run(
        "audit-project.ts",
        pkg(
          { a: "bun ci" },
          { devEngines: { packageManager: names.map((name) => ({ name, version: "1" })) } },
        ),
        NONE,
      ).out;
    expect(listed("pnpm")).toContain("BUN005");
    expect(listed("pnpm", "npm")).not.toContain("BUN005");
  });
  test.each([
    ["RUN bun ci", 1],
    ['CMD ["bun", "a.js"]', 0],
    ["RUN npm ci", 2],
    ["RUN git grep bun install", 2],
  ] as const)("A3 `%s` on the image of another runtime: exit %p", (line, code) => {
    const files = { "package.json": json({ name: "r" }), Dockerfile: `FROM node:26\n${line}\n` };
    expect(run("audit-project.ts", { ...PNPM, ...files }, NONE).code).toBe(code);
  });
  test.concurrent.each([
    ["bun run --filter '*' test", true],
    ["bun run --filter=* test", true],
    ["bun run -F '*' test", true],
    ["bun run -F'*' test", true],
    ["bun --filter '*' test", true],
    ["bun run --filter root test", true],
    ["bun run --filter . test", true],
    ["bun run --filter '!a' test", true],
    ["bun run --filter '*' --filter '!root' test", false],
    ["bun run --filter '!root' test", false],
    ["bun x --filter '*' test", false],
    ["bun run lint && bun run --filter '*' test", true],
    ["bun run --filter './packages/*' test", false],
    ["bun run --filter '*' unit", false],
    ["bun run --workspaces test", false],
    ["pnpm -r run test", false],
  ] as const)("A3 the root script `%s` calls itself: %p", (test_, loops) => {
    const root = { name: "root" };
    expect(ofPnpm(pkg({ test: test_ }, root)).includes("BUN006")).toBe(loops);
    const alone = { "pnpm-lock.yaml": "" };
    expect(ofPnpm(pkg({ test: test_ }, root), alone).includes("BUN006")).toBe(loops);
    expect(ofPnpm(pkg({ test: test_ }, { ...root, workspaces: ["a"] }))).not.toContain("BUN006");
    expect(ofPnpm(pkg({ test: test_ }, root), { "bun.lock": "{}" })).not.toContain("BUN006");
  });
  test("A2 broken, unread and marked files", () => {
    const broken = audit(step("[a\n  b: :"));
    expect([broken.code, broken.err.startsWith("input error: cannot parse")]).toEqual([2, true]);
    expect(audit({ ".gitlab-ci.yml": "a: 1\n" }).out).toContain(".gitlab-ci.yml (only GitHub");
    expect(audit({ "package.json": `\uFEFF${json(TYPES)}` }).code).toBe(0);
  });
});

test.each<[string, Files, readonly string[]]>([
  ["in src/build", { "src/build/a.ts": 'import { v4 } from "uuid";' }, ["uuid"]],
  ["built output", { "dist/a.js": 'import "uuid";' }, []],
  ["comment in import()", { "a.ts": 'await import(/* x */ "ioredis");' }, ["ioredis"]],
  ["template literal", { "a.ts": "await import(`ioredis`);" }, ["ioredis"]],
  ["several lines", { "a.ts": 'import {\n  v4, // id\n} from "uuid";' }, ["uuid"]],
  ["re-export", { "a.ts": 'const q = /["`]/;\nexport * from "uuid";' }, ["uuid"]],
  ["vue", { "a.vue": '<p>it\'s</p>\n<script setup>\nimport "uuid";\n</script>' }, ["uuid"]],
  ["comments", { "a.ts": '// import "uuid"\n/* import a from "uuid" */' }, []],
  [
    "text",
    { "a.ts": 'const a = \'import "uuid"\', b = `require("uuid")`, c = /from "uuid"/;' },
    [],
  ],
  ["alias", { "package.json": '{ "dependencies": { "h": "npm:bcrypt@5" } }' }, ["bcrypt"]],
  ["shim", { "package.json": '{ "dependencies": { "uuid": "npm:@acme/u@1" } }' }, []],
  [
    "excluded",
    workspace({ "packages/old/package.json": '{ "dependencies": { "uuid": "1" } }' }),
    [],
  ],
])("B1 builtin-scan: %s", (_, files, packages) => {
  const result = run("builtin-scan.ts", { "package.json": "{}", ...files }, [
    "--imports",
    "--json",
  ]);
  const names = [...result.out.matchAll(/"package": "(.+)"/g)].map((match) => match[1]);
  expect(names).toEqual([...packages]);
  expect(result.code).toBe(packages.length === 0 ? 0 : 1);
});

test("B1 builtin-scan names the package.json that declares an import", () => {
  const files = { "package.json": "{}", "api/src/a.ts": 'import "uuid";', "b.ts": 'import "ws";' };
  const manifest = { "api/package.json": '{ "dependencies": { "uuid": "1" } }' };
  const { out } = run("builtin-scan.ts", { ...files, ...manifest }, ["--imports"]);
  expect(out).toContain("uuid (api/package.json dependencies)");
  expect(out).toContain("ws ((not declared) import)");
});

const REPLACED = { dependencies: { ioredis: "5" } };
const PNPM: Files = {
  "package.json": json(REPLACED),
  "pnpm-lock.yaml": "lockfileVersion: '9.0'\n",
};
const listed = (more: object): Files => ({ "package.json": json({ ...REPLACED, ...more }) });
test.each<[string, Files, string]>([
  ["the lockfile of pnpm", PNPM, "pnpm"],
  ["the lockfile of npm", { ...listed({}), "package-lock.json": "{}" }, "npm"],
  ["the lockfile of yarn", { ...listed({}), "yarn.lock": "" }, "yarn"],
  ["packageManager", listed({ packageManager: "pnpm@11.1.0" }), "pnpm"],
  ["a module whose name starts alike", { ...PNPM, "a.ts": 'import "bundle-name";' }, "pnpm"],
  // A file that asks for Bun, or names something else, runs without it too.
  ...[
    'const run = typeof Bun === "undefined" ? spawn : Bun.spawn(["a"]);',
    "if (globalThis.Bun) Bun.serve({ port: 1 });",
    'import { Bun } from "./bakery.ts";\nBun.bake({ a: 1 });',
    "const f = (Bun: Oven) => Bun.bake({ a: 1 });",
    "shop.Bun.bake({ a: 1 });",
    '// Bun.serve({ port: 1 });\nconst a = "Bun.serve({ port: 1 })";',
    "// #!/usr/bin/env bun",
  ].map((text): [string, Files, string] => [text, { ...PNPM, "src/a.ts": text }, "pnpm"]),
  [
    "the global as the text of a page",
    { ...PNPM, "src/a.tsx": "const a = <code>Bun.serve(options)</code>;" },
    "pnpm",
  ],
])("B2 builtin-scan gives a project without Bun no advice: %s", (_, files, manager) => {
  const { code, out, err } = run("builtin-scan.ts", files, []);
  expect([code, out]).toEqual([2, ""]);
  expect(err).toContain(`uses Bun; ${manager} installs it`);
  expect(err).toContain("--migrate");
  const moving = run("builtin-scan.ts", files, ["--migrate"]);
  expect([moving.code, moving.err]).toEqual([1, ""]);
  expect(moving.out).toContain("ioredis (package.json dependencies)");
});

test.each<[string, Files]>([
  ["no other manager is named", listed({})],
  ["Bun installs it", { ...listed({}), "bun.lock": "{}" }],
  ["the types of Bun", { ...PNPM, ...listed(TYPES) }],
  ["a script", { ...PNPM, ...listed({ scripts: { dev: "bun src/a.ts" } }) }],
  ["a workflow", { ...PNPM, ...step("bun test") }],
  ["an image", { ...PNPM, ...image("") }],
  ["an import of bun", { ...PNPM, "src/a.ts": 'import { sql } from "bun";' }],
  ["an import of bun:sqlite", { ...PNPM, "src/a.ts": 'import { Database } from "bun:sqlite";' }],
  ["the global", { ...PNPM, "server.js": "Bun.serve({ fetch: () => new Response() });" }],
  ["the global as a list", { ...PNPM, "a.ts": "const [, , name] = [...Bun.argv.slice(1)];" }],
  ["a first line for bun", { ...PNPM, "bin/a.ts": "#!/usr/bin/env -S bun run\nmain();" }],
])("B2 builtin-scan judges a project that uses Bun: %s", (_, files) => {
  const { code, out } = run("builtin-scan.ts", files, []);
  expect([code, out.includes("ioredis (package.json dependencies)")]).toEqual([1, true]);
});

test("B2 a package is judged with its workspace", () => {
  const root = mkdtempSync(join(HOME, "w-"));
  const write = (name: string, text: string) => {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), text);
  };
  write("pnpm-workspace.yaml", "packages: [packages/*]\n");
  write("pnpm-lock.yaml", "");
  write("package.json", "{}");
  write("packages/a/package.json", json(REPLACED));
  const script = join(SKILL, "scripts/bun/builtin-scan.ts");
  const code = () =>
    spawnSync(process.execPath, [script, "--root", join(root, "packages/a")], { cwd: HOME }).status;
  expect(code()).toBe(2);
  write("package.json", json(TYPES));
  expect(code()).toBe(1);
});

test.each<[string, readonly string[], number]>([
  ["A=1\r\nB=2\r\n", ["A", "B"], 0],
  ["K: v\n1K=v\nN:v", ["1K", "K"], 0],
  ['K="v\nQ=w', ["K", "Q"], 0],
  ['K="v\nQ=w"\nZ=1', ["K", "Z"], 0],
  ["K='ab' # $HOME", ["K"], 0],
  ["K: 'a$b'", ["K"], 1],
  ["K='a\n$b'", ["K"], 1],
  ["K='a\\$b'", ["K"], 0],
])("E1 env-files reads %j as Bun does", (text, keys, code) => {
  const result = run("env-files.ts", { ".env": text }, ["--json"]);
  const found = /"keys": \[([^\]]*)\]/.exec(result.out)?.[1] ?? "";
  const names = [...found.matchAll(/"(.+)"/g)].map((match) => match[1] ?? "");
  names.sort((a, b) => a.localeCompare(b));
  expect([names, result.code]).toEqual([[...keys], code]);
});

test("E1 env-files: the mode is that of the shell, and only one is asked for", () => {
  const mode = (value: string) => run("env-files.ts", {}, [], { NODE_ENV: value }).out;
  expect(["", "staging", "test"].map((value) => /mode: (\w+)/.exec(mode(value))?.[1])).toEqual([
    "development",
    "development",
    "test",
  ]);
  expect(run("env-files.ts", {}, ["--test", "--node-env", "production"]).code).toBe(2);
  const off = run("env-files.ts", { ".env": "A=1", "bunfig.toml": "env = false" }, []);
  expect([off.code, off.out.includes("loaded")]).toEqual([0, false]);
});
