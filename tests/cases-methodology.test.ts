/**
 * Laws of the scripts of the topic `methodology`, as tables of violations
 * and correct look-alikes.
 *
 * Statements:
 *   I1  test-inventory flags a test that proves little, however the project
 *       writes it, and leaves its correct look-alike alone.
 *   I2  It never ends well on something it did not read: no test at all, a
 *       file that does not parse.
 *   I3  A broken link, a loop of links and a path without a test are named
 *       and do not stop the run.
 *   E1  mutation-sample edits code that runs, and nothing else: no text, no
 *       type, no tag.
 *   E2  The file has its old bytes after every ending, and a signal ends the
 *       run at once.
 *   E3  A run out of time leaves no process behind.
 *   E4  A file that cannot be edited is an input error.
 *
 * Run from a scratch project:
 *   cp -r <skill>/tests . && SKILL_ROOT=<skill> bun test tests/cases-methodology.test.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawn, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";

const SKILL = resolve(process.env["SKILL_ROOT"] ?? join(import.meta.dir, ".."));
const SAMPLE = join(SKILL, "scripts/methodology/mutation-sample.ts");
const INVENTORY = join(SKILL, "scripts/methodology/test-inventory.ts");

let scratch = "";
beforeAll(() => {
  scratch = mkdtempSync(join(process.cwd(), ".cases-methodology-"));
});
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

function project(files: Readonly<Record<string, string>>): string {
  const root = mkdtempSync(join(scratch, "p-"));
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(join(root, name, ".."), { recursive: true });
    writeFileSync(join(root, name), text);
  }
  return root;
}

function run(script: string, args: readonly string[], cwd: string) {
  const ran = spawnSync(process.execPath, [script, ...args], { cwd, encoding: "utf8" });
  return { code: ran.status, out: ran.stdout, err: ran.stderr };
}

/** The flags of the text output, as `flag:line`, and the number of tests. */
function inventory(source: string, name = "a.test.tsx"): { tests: number; flags: string[] } {
  const { out } = run(INVENTORY, ["."], project({ [name]: source }));
  return {
    tests: Number(/(\d+) test\(s\)/.exec(out)?.[1] ?? 0),
    flags: [...out.matchAll(/^ {2}([a-z]+-?[a-z]+) +\S+:(\d+) /gm)].map(
      ([, flag, line]) => `${flag}:${line}`,
    ),
  };
}

const GOOD = "expect(run()).toBe(1);";
const NEXT = `test("b", () => { ${GOOD} });`;

describe("I1: what a test proves", () => {
  test.each<[string, string, string]>([
    ["a typed table", 'test.each<number>([1])("a", (n) => { run(n); });', "no-assertion:1"],
    ["a template table", 'it.each`\n a\n ${1}\n`("$a", ({ a }) => { run(a); });', "no-assertion:1"],
    ["a modifier below", 'test\n  .concurrent("a", () => { run(); });', "no-assertion:1"],
    [
      "another name",
      'import { test as t1 } from "x";\nt1("a", () => { run(); });',
      "no-assertion:2",
    ],
    ["extend", 'const db = test.extend({});\ndb("a", () => { run(); });', "no-assertion:2"],
    ["a quote in a pattern", `test("a", () => { run(/"/g); });\n${NEXT}`, "no-assertion:1"],
    ["a bracket in a pattern", `test("a", () => { run(/\\(/); });\n${NEXT}`, "no-assertion:1"],
    ["an apostrophe in JSX", `test("a", () => { r(<p>it's</p>); });\n${NEXT}`, "no-assertion:1"],
    ["no matcher", 'test("a", () => { expect(run()); });', "no-assertion:1"],
    [
      "a group off",
      `describe.skip("d", () => {\n  test("a", () => { ${GOOD} });\n});`,
      "disabled:2",
    ],
    [
      "groups off",
      `describe.skip.each([1])("d", () => {\n  it("a", () => { ${GOOD} });\n});`,
      "disabled:2",
    ],
    ["an option", `test("a", { skip: true }, () => { ${GOOD} });`, "disabled:1"],
    ["a title alone", 'test("a");', "disabled:1"],
    [
      "toThrowError",
      'test("a", () => { expect(() => run()).not.toThrowError(); });',
      "weak-only:1",
    ],
    [
      "a mock of a string",
      'test("a", () => { const f = vi.fn().mockReturnValue("b"); expect(f()).toBe("b"); });',
      "mock-echo:1",
    ],
    [
      "a mock of an object",
      'test("a", async () => { vi.mocked(f).mockResolvedValue({ id: 1 }); expect(await f()).toEqual({ id: 1 }); });',
      "mock-echo:1",
    ],
    [
      "a mock with a function",
      'test("a", () => { const f = vi.fn(() => ({ id: 1 })); expect(f(2)).toEqual({ id: 1 }); });',
      "mock-echo:1",
    ],
  ])("%s is flagged", (_name, source, flag) => {
    expect(inventory(source).flags).toEqual([flag]);
  });

  test.each<[string, string]>([
    ["a typed table", 'test.each<number>([1])("a", (n) => { expect(run(n)).toBe(n); });'],
    ["text with an apostrophe", `test("a", () => { render(<p>don't</p>); ${GOOD} });`],
    ["a group that runs", `describe("skip", () => { test("a", () => { ${GOOD} }); });`],
    ["another option", `test("a", { retry: 2 }, () => { ${GOOD} });`],
    ["a method of assert", 'test("a", () => { assert.equal(run(), 1); });'],
    [
      "an import",
      'import { equal as eq } from "node:assert";\ntest("a", () => { eq(run(), 1); });',
    ],
    ["expect.soft", 'test("a", () => { expect.soft(run()).toBe(1); });'],
    ["expect.poll", 'test("a", async () => { await expect.poll(() => run()).toBe(1); });'],
    ["expect.element", 'test("a", async () => { await expect.element(run()).toBeVisible(); });'],
    ["a type", 'test("a", () => { expectTypeOf(run).returns.toEqualTypeOf<number>(); });'],
    ["a named helper", 'test("a", () => { expectOrder(run()); });'],
    ["not.toBeDefined", 'test("a", () => { expect(run()).not.toBeDefined(); });'],
    ["not.toHaveBeenCalled", 'test("a", () => { expect(run).not.toHaveBeenCalled(); });'],
    [
      "code between the mock and the check",
      'test("a", () => { isAdmin.mockReturnValue(false); expect(canDelete(user)).toBe(false); });',
    ],
    ["a test that must fail", `test.failing("a", () => { ${GOOD} });`],
    [
      "a function of the file that asserts",
      `const ok = (a) => { ${GOOD} };\nfunction refused(a) { return ok(a); }\ntest("a", () => refused(1));`,
    ],
    [
      "a query that throws",
      'import { screen } from "@testing-library/react";\ntest("a", () => { expect(screen.getByText("x")).toBeTruthy(); });',
    ],
  ])("%s is one test and not flagged", (_name, source) => {
    expect(inventory(source)).toEqual({ tests: 1, flags: [] });
  });

  test("one title is a duplicate in one group, not in two, and not when it is computed", () => {
    const one = `test("a", () => { ${GOOD} });`;
    const two = `describe("x", () => {\n${one}\n});\ndescribe("y", () => {\n${one}\n${one}\n});`;
    expect(inventory(two).flags).toEqual(["duplicate:6"]);
    const computed = `test(\`\${name} works\`, () => { ${GOOD} });`;
    expect(inventory(`${computed}\n${computed}`)).toEqual({ tests: 2, flags: [] });
  });

  test("a function without an assertion and a locator prove nothing", () => {
    const helper = 'const load = () => { run(); };\ntest("a", () => { load(); });';
    expect(inventory(helper).flags).toEqual(["no-assertion:2"]);
    const locator = 'test("a", () => { expect(page.getByText("x")).toBeTruthy(); });';
    expect(inventory(locator).flags).toEqual(["weak-only:1"]);
  });

  test("a method, a function and a variable named like a test are no tests", () => {
    const source = `class R { test(a: string): string { return a; } }
function it(a: string) { return a; }
items.map((it) => it(1));
${NEXT}`;
    expect(inventory(source, "a.test.ts")).toEqual({ tests: 1, flags: [] });
  });
});

describe("I2 and I3: what was not read", () => {
  test.each<[string, string, string]>([
    ["no test", "export const x = 1;\n", "no test found in 1 test file(s)"],
    ["a file that does not parse", 'test("a", () => {\n', "a.test.ts does not parse"],
  ])("%s is exit 2", (_name, source, says) => {
    const ran = run(INVENTORY, [".", "--strict"], project({ "a.test.ts": source }));
    expect(ran.code).toBe(2);
    expect(ran.err).toContain(says);
  });

  test("a file without a test, an empty path and links that lead nowhere are named", () => {
    const root = project({ "t/a.test.ts": NEXT, "t/b.test.ts": "export {};\n", "empty/x.md": "" });
    symlinkSync("../nope.ts", join(root, "t/c.test.ts"));
    symlinkSync(".", join(root, "t/self"));
    const ran = run(INVENTORY, ["t", "empty", "--strict"], root);
    expect(ran.code).toBe(0);
    expect(ran.out).toContain("2 test file(s), 1 test(s)");
    for (const says of ["no test found in t/b.test.ts", "under empty", "broken link t/c.test.ts"])
      expect(ran.err).toContain(says);
  });
});

describe("E1: where an edit is made", () => {
  test.each<[string, string, string, string[]]>([
    ["an operator at the end of a line", "a.ts", "f(a &&\n  b);\n", ["f(a ||"]],
    ["operators without spaces", "a.ts", "f(a>=b+c);\n", ["f(a>b+c);", "f(a>=b-c);"]],
    ["a separator and a fraction", "a.ts", "f(50_00,\n0.2);\n", ["f(5001,", "1.2);"]],
    [
      "code beside text in JSX",
      "a.tsx",
      "const a = (\n  <ul\n    id='a && b'\n  >\n    http://x 9 && true {n - m}\n  </ul>\n);\n",
      ["http://x 9 && true {n + m}"],
    ],
    [
      "a value and not a type",
      "a.ts",
      "f((o: { ok: true }, k: 3 | 4 = 4 as 4): 5 => g<6>(o));\n",
      ["f((o: { ok: true }, k: 3 | 4 = 5 as 4): 5 => g<6>(o));"],
    ],
    [
      "no sign, comment, text or pattern",
      "a.ts",
      "// a > 1\nf(-a, 'b > 1', `c > 1`, /e{2}/);\n",
      [],
    ],
  ])("%s", (_name, file, source, expected) => {
    const args = ["--file", file, "--test", "true", "--dry-run", "--count", "99"];
    const { out } = run(SAMPLE, args, project({ [file]: source }));
    expect([...out.matchAll(/^ {2}\+ (.*)$/gm)].map(([, line]) => line)).toEqual(expected);
  });
});

describe("E2 to E4: the file and the processes", () => {
  const source = "export const f = (a: number) => a > limit;\n";

  test.each([
    ["SIGINT", 130],
    ["SIGTERM", 143],
    ["SIGHUP", 129],
    ["SIGQUIT", 131],
  ] as const)("%s ends the run and restores the file", async (signal, code) => {
    const root = project({ "a.ts": source });
    const command = "grep -q 'a > limit' a.ts || { touch edited; sleep 3; }";
    const child = spawn(process.execPath, [SAMPLE, "--file", "a.ts", "--test", command], {
      cwd: root,
      stdio: "ignore",
    });
    const { promise, resolve: ended } = Promise.withResolvers<number | null>();
    child.on("exit", ended);
    // The next step needs the edit in place; the time limit of the test ends a wait in vain.
    while (!existsSync(join(root, "edited"))) await Bun.sleep(25);
    const sent = performance.now();
    child.kill(signal);
    await expect(promise).resolves.toBe(code);
    expect(performance.now() - sent).toBeLessThan(2000);
    expect(readFileSync(join(root, "a.ts"), "utf8")).toBe(source);
  });

  test("a run out of time ends with everything it started", async () => {
    const root = project({ "a.ts": source });
    const command = "grep -q 'a > limit' a.ts || (sleep 2; touch late) && true";
    const ran = run(SAMPLE, ["--file", "a.ts", "--test", command, "--timeout", "1"], root);
    expect(ran.code).toBe(3);
    await Bun.sleep(1500);
    expect(existsSync(join(root, "late"))).toBe(false);
  });

  test("bytes that are not UTF-8 are refused and kept", () => {
    const root = project({});
    const bytes = Buffer.concat([Buffer.from("f(1); // caf"), Buffer.from([0xe9, 0x0a])]);
    writeFileSync(join(root, "a.ts"), bytes);
    expect(run(SAMPLE, ["--file", "a.ts", "--test", "true"], root).code).toBe(2);
    expect(readFileSync(join(root, "a.ts")).equals(bytes)).toBe(true);
  });

  test("a folder, a broken file and a file without permission are input errors", () => {
    const root = project({ "a.ts": source, "broken.ts": "f(1\n" });
    chmodSync(join(root, "a.ts"), 0o444);
    // The user root may write every file.
    const files = process.getuid?.() === 0 ? [".", "broken.ts"] : [".", "broken.ts", "a.ts"];
    for (const file of files) {
      const ran = run(SAMPLE, ["--file", file, "--test", "true"], root);
      expect({ file, code: ran.code }).toEqual({ file, code: 2 });
      expect(ran.err).toStartWith("input error: ");
    }
  });
});
