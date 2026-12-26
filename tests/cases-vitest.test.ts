/**
 * Laws of the scripts of the topic `vitest`: a violation written the way
 * projects write it is found, and the correct code next to it is not.
 *
 * Statements:
 *   V1  test-smells reports a rule in every form of its table and in no look-alike.
 *   V2  test-smells reads each file once, names a dead link, refuses an unreadable file.
 *   V3  vitest-audit finds an option by its place under `test`, not by its name alone.
 *   V4  vitest-audit judges a script by the commands it runs.
 *   V5  vitest-audit compares versions with and without an install.
 *   V6  vitest-audit says what it did not check.
 *   V8  vitest-audit reads `catalog:`, and names the packages of a workspace root without Vitest.
 *   V9  vitest-audit reports a DOM emulation only where the package has the browser mode too.
 *   V10 vitest-audit --skip leaves out the rules it names, says so, and refuses what is no rule.
 *   V7  report-summary lists a failure outside a test next to a failed test.
 *
 * Run from a scratch project:
 *   cp -r <skill>/tests . && SKILL_ROOT=<skill> bun test tests/cases-vitest.test.ts
 */

import { afterAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const SKILL = resolve(process.env["SKILL_ROOT"] ?? join(import.meta.dir, ".."));

const scratch = mkdtempSync(join(process.cwd(), ".cases-vitest-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

type Files = Readonly<Record<string, string>>;

function project(files: Files): string {
  const root = mkdtempSync(join(scratch, "p-"));
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), text);
  }
  return root;
}

function run(script: string, cwd: string, ...args: readonly string[]) {
  const file = join(SKILL, "scripts/vitest", script);
  const result = spawnSync(process.execPath, [file, ...args], { cwd, encoding: "utf8" });
  return { code: result.status, out: result.stdout, err: result.stderr };
}

/** The rules that a scan of one test file reports. */
function smells(code: string, name = "a.test.ts"): string[] {
  const { out } = run("test-smells.ts", project({ [name]: code }), ".");
  return [...out.matchAll(/^(?:error|warn) +(\S+)/gm)].map((match) => match[1] ?? "");
}

/**
 * A rule, then code that breaks it (`+`) and correct code that looks like it (`-`).
 * A line with `T` stands inside an async test, `\n` is a line break, `~` a backtick.
 */
const SMELLS = String.raw`
focused
+ test.concurrent.only("a", () => {});
+ test["only"]("a", () => {});
+ test("a", { only: true }, () => {});
+ const dbTest = test.extend({ n: 1 });\ndbTest.only("a", () => {});
+ import { test as check } from "vitest";\ncheck.only("a", () => {});
- test("rejects test.only in CI", () => {});
- const code = ~\n  test.only("a", () => {});\n~;
- import { fit } from "./layout.ts";\ntest("a", () => {\n  fit("wide");\n});
- T expect(rule({ only: true })).toBe(1);
done-callback
+ test("a", function (done) {\n  done();\n});
+ test("adds, then removes", (done) => {\n  done();\n});
+ test(\n  "a long title",\n  (done) => {\n    done();\n  },\n);
+ test("a", (done: () => void) => {\n  done();\n});
+ beforeEach((done) => {\n  done();\n});
- test.each([true, false])("a %s", (done) => {\n  expect(done).toBe(done);\n});
- T stream.on(finish, (done) => done());
nested-hoisted
+ describe("a", () => {\n  const mocks = vi.hoisted(() => 1);\n});
+ beforeEach(() => vi.mock(import("./x.ts")));
+ describe("a", () => {\n  vi.mock<object>(import("./x.ts"));\n});
+ describe("a", () => { vitest.unmock("x"); });
- const mocks = vi.hoisted(() => ({ send: vi.fn() }));\nvi.mock(import("./x.ts"), () => mocks);
- const code = ~\n  vi.mock(import("./x.ts"));\n~;
- test("a", () => {\n  render(<p>Don't (yet</p>);\n});\nvi.mock(import("./x.ts"));
unawaited-async
+ T expect.soft(load()).resolves.toBe(1);
+ T void expect(load()).resolves.toBe(1);
+ T expect(async () => {\n    await load();\n  }).rejects.toThrow();
+ test("a", () => { expect(load()).resolves.toBe(1); });
+ T expect(\n    render(),\n  ).toMatchFileSnapshot("./x.html");
+ T const p = load()\n  expect(p).resolves.toBe(1)
- T await Promise.all([\n    expect(load(1)).resolves.toBe(1),\n    expect(p).rejects.toThrow(),\n  ]);
- test("a", () =>\n  expect(load(1)).resolves.toBe(1));
- T const p =\n    expect(load(1)).rejects.toThrow();\n  await p;
- const code = ~\n  expect(p).resolves.toBe(1);\n~;
real-sleep
+ T await new Promise<void>((resolve) => setTimeout(resolve, 500));
+ T await new Promise((resolve) => {\n    setTimeout(resolve, 1_000);\n  });
+ T await new Promise((resolve) => setTimeout(resolve, DELAY_MS));
+ import { setTimeout } from "node:timers/promises";\ntest("a", async () => {\n  await setTimeout(500);\n});
- T await new Promise((resolve) => setTimeout(resolve, 0));
- T vi.useFakeTimers();\n  const p = new Promise((r) => setTimeout(r, 500));\n  await vi.advanceTimersByTimeAsync(500);
- T await new Promise((ok, fail) => { setTimeout(fail, 5000); server.once(ok); });
string-mock-path
+ vi.mock("@/api");
+ vi.mock<object>("./x", () => ({}));
+ vi.mock(~./x~);
- vi.mock("@scope/api");
- vi.mock(import("@/api"));
spy-on-namespace
+ import * as api from "@/api";\nvi.spyOn(api, "get");
+ import def, * as api from "./api";\nvi.spyOn(api, "get");
- import * as fs from "node:fs";\nvi.spyOn(fs, "readFileSync");
env-assignment
+ T process.env = { ...process.env, X: "1" };
+ T delete process.env.X;
+ T process.env.X ??= "1";
- T expect(process.env.X === "1").toBe(true);
global-assignment
+ T (globalThis as any).fetch = vi.fn();
+ T globalThis["fetch"] = vi.fn();
+ T Object.defineProperty(window, "matchMedia", { value: vi.fn() });
- T expect(globalThis["x"] === 1).toBe(true);
retry-in-test
+ test("a", { retry: { count: 2 } }, () => {});
+ describe("a", { retry: RETRIES }, () => {});
- test("a", { retry: 0 }, () => {});
- T const q = createClient({ retry: 3 });
dom-snapshot
+ T expect(renderToStaticMarkup(x)).toMatchSnapshot();
+ T const html = renderToString(x);\n  expect(html).toMatchInlineSnapshot();
- T expect(total(x)).toMatchInlineSnapshot();
unretried-dom-read
+ T const b = page.getByRole("button");\n  expect(b.element()).toBeVisible();
- T await expect(page.getByRole("button")).toMatchScreenshot("b");
- T const b = page.getByRole("button");\n  await expect.element(b).toBeVisible();
query-by-structure
+ T document.querySelector<HTMLElement>(".x");
- T page.getByRole("button");
`;

describe("V1: test-smells", () => {
  for (const [, rule = "", cases = ""] of SMELLS.matchAll(/^([a-z-]+)\n((?:[+-] .*\n)+)/gm))
    test(rule, () => {
      for (const line of cases.trimEnd().split("\n")) {
        const code = line
          .slice(2)
          .replaceAll(String.raw`\n`, "\n")
          .replaceAll("~", "`");
        const file = code.startsWith("T ")
          ? `test("a", async () => {\n  ${code.slice(2)}\n});`
          : code;
        // The last two rules hold only in files of the browser project.
        expect([line, smells(file, "a.browser.test.tsx").includes(rule)]).toEqual([
          line,
          line.startsWith("+"),
        ]);
      }
    });
});

test("V2: each file once, dead links named, unreadable files refused", () => {
  const root = project({ "r/a.test.ts": 'test.only("a", () => {});', "r/b.ts": "" });
  symlinkSync("nowhere.ts", join(root, "r/c.test.ts"));
  symlinkSync(".", join(root, "r/self"));
  const { code, out, err } = run("test-smells.ts", root, "r", "r/a.test.ts");
  expect([code, out.includes("1 test file(s): 1 error(s)")]).toEqual([1, true]);
  expect(err).toContain("c.test.ts");

  const lines = Array.from({ length: 300 }, () => "x").join("\n");
  const snap = project({ "a.test.ts": "", "__snapshots__/a.test.ts.snap": `${lines}\n` });
  expect(run("test-smells.ts", snap, "--strict").code).toBe(0);
  if (process.getuid?.() !== 0) {
    chmodSync(join(root, "r/a.test.ts"), 0);
    expect(run("test-smells.ts", root, "r").code).toBe(2);
  }
});

test("V2: files of other runners are left out, and a habit is one finding per file", () => {
  const env = 'process.env.A = "1";\nprocess.env.B = "2";';
  const other = { "b.test.ts": `import { test } from "bun:test";\n${env}` };
  const { out, err } = run("test-smells.ts", project({ "a.test.ts": env, ...other }), ".");
  expect(out.match(/env-assignment/g)).toHaveLength(1);
  expect(out).toContain("(2 places in this file)");
  expect(err).toContain("1 test file(s) of another runner");
  expect(run("test-smells.ts", project(other), ".").code).toBe(2);
});

const GUARD = "throw new Error('Run `bun run test`');";
const TEST_OPTIONS = "restoreMocks: true, expect: { requireAssertions: true }";
const config = (options: string, around = ""): string =>
  `process.env.TZ = "UTC";\nexport default defineConfig({ ${around} test: { ${TEST_OPTIONS}, ${options} } });`;

/** The rules (and with them the "not checked" lines) for a clean project with some files changed. */
function audit(files: Files, pkg: Record<string, unknown> = {}, ...args: string[]): string[] {
  const root = project({
    "package.json": JSON.stringify({
      scripts: { test: "vitest run" },
      devDependencies: { vitest: "5.1.2", vite: "8.4.6" },
      ...pkg,
    }),
    ".gitignore": ".vitest\ncoverage\n",
    "bunfig.toml": '[test]\npreload = ["./guard.ts"]\n',
    "guard.ts": GUARD,
    "vitest.config.ts": config(""),
    ...files,
  });
  const { out } = run("vitest-audit.ts", root, ...args);
  return [...out.matchAll(/^(?:(?:error|warn) +(\S+)|(not checked: .*))/gm)].map(
    (match) => match[1] ?? match[2] ?? "",
  );
}
const configured = (options: string, around?: string): string[] =>
  audit({ "vitest.config.ts": config(options, around) });
const VERSIONS = { vitest: "5.1.2", vite: "8.4.6" };

/** What a row changes in the clean project: how its text is read is the first word. */
const CHANGES: Readonly<Record<string, (text: string, name: string) => string[]>> = {
  option: (text) => configured(text),
  config: (text) => configured("", text),
  script: (text) => audit({}, { scripts: { test: "vitest run", x: text } }),
  test: (text) => audit({}, { scripts: { test: text, x: "vitest run" } }),
  package: (text, name) => audit({}, { devDependencies: { ...VERSIONS, [name]: text } }),
  file: (text, name) => audit({ [name]: text.replaceAll(String.raw`\n`, "\n") }),
};

/** Statement, change, the text of it, and after `=>` the rules that are reported. */
const AUDITS = String.raw`
V3 option retry: process.env.CI ? 2 : 0 => global-retry
V3 option retry: 0 =>
V3 option "workspace": ["a"] => removed-workspace
V3 option name: "minWorkers" =>
V3 option update: true => update-in-config
V3 option projects: [{ test: { name: "a", minWorkers: 1 } }] => removed-min-workers
V3 option projects: [{ extends: true, test: {} }] => redundant-extends-true
V3 option browser: { enabled: false } =>
V3 option browser: { headless: true, x: [{}], api: 1 } => deprecated-browser-api browser-provider-missing
V3 option coverage: { provider: "custom", include: ["src"] } =>
V3 option coverage: { provider: "istanbul", include: ["src"] } => coverage-provider-missing
V3 config resolve: { alias: { workspace: "/x" } }, =>
V3 config plugins: [icons({ sequential: true, retry: 3 })], =>
V3 file:vitest.config.ts process.env['TZ'] ??= 'UTC'; export default { test: { a: 1 } }; => require-assertions-off
V4 script bun test-data/gen.ts =>
V4 script echo 'not bun test' && vitest run && sort -u x =>
V4 script vitest run --update=new =>
V4 script vitest run -u => update-in-script
V4 script bun run test -u => update-in-script
V4 script bunx --bun vitest run => vitest-on-bun
V4 script vitest run --retry=3 => global-retry
V4 script bun test src => bun-test-in-script
V4 test bun run x =>
V4 test turbo run test => test-script-unknown
V4 test jest => test-script-not-vitest
V4 file:bunfig.toml [test]\n# preload = ['./guard.ts'] => bun-test-guard-missing
V4 file:.gitignore **/.vitest/ =>
V4 file:.gitignore !.vitest => gitignore-vitest
V5 package:@vitest/coverage-v8 4.0.0 => vitest-family-mismatch
V5 package:@vitest/eslint-plugin 1.6.28 =>
V5 package:vite 5.4.0 => vite-too-old
V5 package:vitest 3.2.0 => vitest-old-major
V5 file:r.ts import { x } from "vitest/reporters"; => removed-entry-reporters
V5 file:r.ts const code = ${"`"}import "vitest/suite";${"`"}; =>
V5 file:vitest.workspace.ts export default []; => removed-workspace-file
`;

for (const statement of ["V3", "V4", "V5"])
  test(`${statement}: vitest-audit`, () => {
    const rows = AUDITS.split("\n").filter((row) => row.startsWith(statement));
    for (const row of rows) {
      const [, change = "", name = "", text = "", rules = ""] =
        /^V\d (\w+)(?::(\S+))? (.*?) =>(.*)$/.exec(row) ?? [];
      const found = CHANGES[change]?.(text, name);
      expect([row, found]).toEqual([row, rules.split(" ").filter((rule) => rule !== "")]);
    }
  });

test("V5: an installed version counts, a broken bunfig.toml is refused", () => {
  const installed = { "node_modules/@vitest/ui/package.json": '{ "version": "4.0.0" }' };
  const listed = { devDependencies: { ...VERSIONS, "@vitest/ui": "5.1.2" } };
  expect(audit(installed, listed)).toEqual(["vitest-family-mismatch"]);
  const broken = project({ "p/package.json": JSON.stringify(listed), "p/bunfig.toml": "x = [" });
  expect(run("vitest-audit.ts", broken, "--root", "p").code).toBe(2);
});

test("V4: the Bun guard is asked for where Bun is used, and Vite+ brings Vitest", () => {
  const rules = (manifest: object, files: Files = {}): string =>
    run("vitest-audit.ts", project({ "package.json": JSON.stringify(manifest), ...files })).out;
  const npm = { scripts: { test: "vitest run" }, devDependencies: VERSIONS };
  expect(rules(npm)).not.toContain("bun-test-guard-missing");
  expect(rules(npm, { "bun.lock": "" })).toContain("bun-test-guard-missing");
  expect(rules({ devDependencies: { "vite-plus": "1" } })).not.toContain("vitest-missing");
});

test("V6: a second config is read, and what is left out is said", () => {
  const e2e = { scripts: { test: "vitest run", e2e: "vitest run -c e2e.config.ts" } };
  expect(audit({ "e2e.config.ts": config("poolOptions: {}") }, e2e)).toEqual([
    "removed-pool-options",
  ]);
  expect(configured('projects: ["packages/*"]').join()).toContain("packages/*");
  expect(configured("...shared").join()).toContain("spread");
  expect(audit({ "vitest.config.ts": "export default shared;" }).join()).toContain("not checked");
  const files = { "packages/a/package.json": '{ "name": "a" }' };
  const inner = audit(files, { workspaces: ["packages/*"] }, "--root", "packages/a");
  expect(inner).not.toContain("vitest-missing");
  expect(inner.join("\n")).toContain(
    "not checked: the scripts and the config of the workspace root",
  );
});

test("V8: the root of a workspace, and the version behind catalog:", () => {
  const at = (files: Files, folder = ".") => {
    const { code, out, err } = run("vitest-audit.ts", project(files), "--root", folder);
    return { code, out, err };
  };
  const json = JSON.stringify;
  const inner = { "packages/a/package.json": json({ devDependencies: VERSIONS }) };
  const yaml = { "package.json": "{}", "pnpm-workspace.yaml": "packages: [packages/*]" };
  const bun = (more: object = {}): Files => ({
    "package.json": json({ workspaces: ["packages/*"], ...more }),
  });
  for (const files of [bun(), yaml, bun({ scripts: { test: "bun run --filter vitest test" } })]) {
    const { code, out, err } = at({ ...inner, ...files });
    expect([code, out]).toEqual([2, ""]);
    expect(err).toContain("nothing was checked");
    expect(err).toContain("  vitest-audit.ts --root packages/a\n");
  }
  for (const files of [
    { ...inner, ...bun({ scripts: { test: "bunx --bun vitest run" } }) },
    { ...inner, ...bun(), "vitest.config.ts": config("") },
    { ...bun(), "packages/a/package.json": "{}" },
  ])
    expect(at(files).out).toContain("error vitest-missing");

  const rules = (vitest: string, catalog: object): string => {
    const taken = { vitest: "catalog:", vite: "8.4.6", "@vitest/ui": "catalog:x" };
    const files = bun({ catalog: { vitest }, catalogs: { x: catalog } });
    const text = json({ scripts: { test: "vitest run" }, devDependencies: taken });
    return at({ ...files, "packages/a/package.json": text }, "packages/a").out;
  };
  const same = rules("5.1.2", { "@vitest/ui": "5.1.2" });
  expect(same).not.toMatch(/mismatch|old-major|version of vitest/);
  expect(rules("5.1.2", { "@vitest/ui": "4.0.0" })).toContain("error vitest-family-mismatch");
  expect(rules("3.2.0", {})).toContain("warn  vitest-old-major");
  expect(rules("5.1.2", {})).toContain("not checked: @vitest/ui catalog:x");
});

test("V9: a DOM emulation is a finding only beside the browser mode", () => {
  const dom = 'environment: "jsdom"';
  const audited = (options: string, devDependencies: Record<string, string> = {}) =>
    audit(
      { "vitest.config.ts": config(options) },
      { devDependencies: { ...VERSIONS, ...devDependencies } },
    );
  for (const name of ["jsdom", "happy-dom"])
    expect(audited(`environment: "${name}"`, { [name]: "27.0.0" })).toEqual([]);
  expect(audited(`${dom}, browser: { enabled: false }`)).toEqual([]);
  const browser = { "@vitest/browser-playwright": "5.1.2" };
  expect(audited("", browser)).toEqual([]);
  expect(audited(dom, browser)).toEqual(["dom-emulation"]);
  expect(audited('environment: "happy-dom"', browser)).toEqual(["dom-emulation"]);
  expect(audited(dom, { "@vitest/browser": "5.1.2" })).toContain("dom-emulation");
  const two = `projects: [{ test: { name: "a", ${dom} } }, { test: { name: "b", browser: { enabled: true } } }]`;
  expect(audited(two)).toContain("dom-emulation");
  const root = project({
    "package.json": JSON.stringify({ devDependencies: { ...VERSIONS, ...browser } }),
    "vitest.config.ts": config(dom),
  });
  const { out } = run("vitest-audit.ts", root);
  expect(out).toContain(
    "installed (@vitest/browser-playwright) too: two environments side by side",
  );
});

test("V10: --skip leaves out what it names, says so, and refuses what is no rule", () => {
  const root = project({
    "package.json": JSON.stringify({
      scripts: { test: "vitest run --retry=2" },
      devDependencies: VERSIONS,
    }),
    "vitest.config.ts": config('workspace: ["a"]'),
    ".gitignore": ".vitest\ncoverage\n",
  });
  const rules = (...args: readonly string[]) => {
    const { code, out, err } = run("vitest-audit.ts", root, ...args);
    return [code, [...out.matchAll(/^(?:error|warn) +(\S+)/gm)].map(([, id]) => id).join(), err];
  };
  const said = (list: string) => `vitest-audit: left out by --skip: ${list}\n`;
  // The rule of the list and the rule of the script.
  expect(rules()).toEqual([1, "global-retry,removed-workspace", ""]);
  expect(rules("--skip", "removed-workspace")).toEqual([
    0,
    "global-retry",
    said("removed-workspace"),
  ]);
  expect(rules("--strict", "--skip", "removed-workspace", "--skip", "global-retry")).toEqual([
    0,
    "",
    said("removed-workspace, global-retry"),
  ]);
  expect(run("vitest-audit.ts", root, "--json", "--skip", "global-retry").out).toContain(
    '"skipped": [\n    "global-retry"\n  ]',
  );
  const unknown = run("vitest-audit.ts", root, "--skip", "retry");
  expect([unknown.code, unknown.out]).toEqual([2, ""]);
  expect(unknown.err).toContain("--skip retry: no such rule; the rules are vitest-missing, ");
  expect(run("vitest-audit.ts", root, "--skip").code).toBe(2);
});

test("V7: report-summary", () => {
  const failed = { fullName: "a", status: "failed", duration: 1, failureMessages: ["no"] };
  const file = { name: "a.ts", status: "failed", message: "hook", assertionResults: [failed] };
  const data = { success: false, numTotalTests: 1, testResults: [file] };
  const root = project({ "r.json": JSON.stringify(data) });
  const { out } = run("report-summary.ts", root, "r.json");
  expect(out).toContain("1 failed, 1 broken file(s)");
  for (const args of ["--slow=", "--top=1.5", "--top= "].map((pair) => pair.split("=")))
    expect(run("report-summary.ts", root, "r.json", ...args).code).toBe(2);
});
