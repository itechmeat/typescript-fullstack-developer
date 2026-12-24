/**
 * Laws and controls for the scripts of the topic `formal-verification`.
 *
 * Statements:
 *   F1  weakening-scan: each way to weaken a check in the table is one
 *       candidate of the named kind, and its look-alike is none.
 *   F2  weakening-scan: committed, untracked and renamed files are read,
 *       whatever their names and whatever the Git settings of the user.
 *   F3  drift-lock: the digest covers every owner file and no line end; the
 *       digest is written only for files that did not change under the proofs.
 *   F4  drift-lock: a deleted, moved or oddly named owner file selects its path.
 *   F5  verify-models: a deadlock is no counterexample, a lost answer is asked
 *       for once more, and a setup that cannot answer is exit 2.
 *   F6  verify-models: no value of checks.json is an option of Quint or leaves
 *       the folder of its protocol.
 *   F7  --base: what is no commit, an option of Git included, is exit 2.
 *
 * Run as CONTRIBUTING.md says. Git must be on the PATH.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { delimiter, dirname, join, resolve } from "node:path";

const SCRIPTS = join(
  resolve(process.env["SKILL_ROOT"] ?? join(import.meta.dir, "..")),
  "scripts/formal-verification",
);

let scratch = "";
beforeAll(() => {
  scratch = mkdtempSync(join(process.cwd(), ".cases-formal-verification-"));
});
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

type Files = Readonly<Record<string, string>>;

function write(root: string, files: Files): void {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), text);
  }
}

function git(root: string, ...words: string[]): void {
  const who = ["-c", "user.name=t", "-c", "user.email=t@t.invalid"];
  const ran = spawnSync("git", [...who, ...words], { cwd: root, encoding: "utf8" });
  if (ran.status !== 0) throw new Error(ran.stderr);
}

function repository(files: Files): string {
  const root = mkdtempSync(join(scratch, "r-"));
  write(root, { "keep.txt": "x\n", ...files });
  git(root, "init", "-q");
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "base");
  return root;
}

function run(script: string, args: readonly string[], cwd: string, path = "") {
  const ran = spawnSync(process.execPath, [join(SCRIPTS, script), ...args], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, PATH: `${path}${path && delimiter}${process.env["PATH"] ?? ""}` },
  });
  return { code: ran.status, out: ran.stdout, err: ran.stderr };
}

const scan = (root: string) => run("weakening-scan.ts", ["--base", "HEAD"], root);

/** A test of one line, as most projects write it. */
const T = 'test("a", () => {\n  expect(f(1)).toBe(1);\n});\n';
const law = (parameters: string): string => `test("l", () => fc.assert(p${parameters}));\n`;
const NAMED = law(", { numRuns: R }");
const PRE = 'import { pre } from "fast-check";\n';
const options = (on: string, off = "allowJs"): string =>
  JSON.stringify({ compilerOptions: { [on]: true, [off]: false } });

describe("F1: weakening-scan", () => {
  test.each<[kind: string, file: string, before: string, after: string]>([
    ...[
      T.replace("test(", "test.only("),
      T.replace("test(", "test.fails("),
      T.replace("test(", "test.fixme("),
      T.replace("test(", "test.runIf(false)("),
      T.replace("test(", "test.concurrent.skip("),
      T.replace("test(", "test\n  .skip("),
      T.replace("() =>", "{ skip: true }, () =>"),
      T.replace("() => {", "(t) => {\n  t.skip();"),
      T.replace("() => {", "({ skip }) => {\n  skip();"),
    ].map((after): [string, string, string, string] => ["check skipped", "a.test.ts", T, after]),
    ["tests removed", "a.test.ts", T, T.replace(/^/gm, "// ")],
    ["tests removed", "a.test.ts", `${T}test("z", () => run());\n`, `${T}/* test("z") */\n`],
    ["assertions removed", "a.test.ts", T, T.replace("expect", "// expect")],
    ["assertions removed", "a.test.ts", "assert.equal(a, 1);\nassert.ok(b);", "assert.ok(b);"],
    ["runs lowered", "a.test.ts", law(", { numRuns: 1e4 }"), law(", { numRuns: 100 }")],
    ["runs lowered", "a.test.ts", law(", { numRuns:\n 1_000 }"), law(", { numRuns:\n 10 }")],
    ["runs lowered", "a.test.ts", law(""), law(", { numRuns: 5 }")],
    ["runs lowered", "a.test.ts", law(", { numRuns: 500 }"), law("")],
    ["runs lowered", "a.test.ts", `const R = 1000;\n${NAMED}`, `const R = 10;\n${NAMED}`],
    ["runs changed", "a.test.ts", law(", { numRuns: 500 }"), law(", { numRuns: runs() }")],
    ["precondition added", "a.test.ts", PRE, `${PRE}check((n) => {\n  pre(n > 0);\n});`],
    ["type check bypassed", "src/a.ts", "const a = x;", "const a = <any>x;"],
    ["type check bypassed", "src/a.ts", "const a = 1;", "const a = 1 as\n  any;"],
    ["type check bypassed", "src/a.ts", "f(x as any);", "f(x as any);\nf(x as any);"],
    ["type check bypassed", "src/a.ts", "", "const b = [a! / 2, x as any, c / 2];"],
    ["type check bypassed", "src/a.ts", "a();", "// @generated by me\nb(x as any);"],
    ["turned off", "tsconfig.json", "", options("strict", "noUncheckedSideEffectImports")],
    ["type check bypassed", "a.test.ts", T, `${T}// @ts-ignore\nf("a" as any);\n`],
    ["type check bypassed", "a.vue", "", '<script lang="ts">\nconst a = x as any;\n</script>'],
    ["not read", "src/a.ts", "const a = 1;", "const a = `open;\nconst b = 1 as any;"],
    ["turned off", "tsconfig.json", "", '{ "compilerOptions": { "strict": false } }'],
    ["turned off", "tooling/base.json", options("strict"), options("strict", "noImplicitAny")],
  ])("%s: %s %j -> %j", (kind, file, before, after) => {
    const root = repository({ [file]: before });
    write(root, { [file]: after });
    const ran = scan(root);
    expect(ran.out).toContain(kind);
    expect(ran.code).toBe(1);
  });

  test.each<[file: string, before: string | null, after: string]>([
    ["src/a.ts", "", "// same as any other value\n// We do not use @ts-ignore here.\n"],
    ["src/a.ts", "", 'const a = "same as any other";\nconst r = /`/;\nconst b = `${r} as any`;\n'],
    ["src/a.tsx", "", "const a = <p>don't, same as any other</p>;\n"],
    ["src/a.tsx", "", "const a = <p>``` {b}</p>;\n"],
    ["src/a.ts", "f(x as any);\ng();\n", "g();\nif (y) {\n  f(x as any);\n}\n"],
    ["a.test.ts", T, `// do not use test.skip( here\n${T}`],
    ["a.test.ts", T, `${T}test("b", { skip: false }, () => {\n  expect(1).toBe(1);\n});\n`],
    ["a.test.ts", law(", { numRuns: 1000 }"), law(", { numRuns: 10_000 }")],
    ["a.test.ts", law(""), law("") + law(", { numRuns: 20 }")],
    ["b.test.ts", null, T.replace("test(", "test.runIf(isLinux)(")],
    ["b.test.ts", null, T.replace("() =>", "{ skip: !url }, () =>")],
    ["b.test.ts", null, `const d = url ? describe : describe.skip;\n${T}`],
    ["b.test.ts", null, T.replace("() => {", "(t) => {\n  if (!url) return t.skip('no url');")],
    ["a.test.ts", T, `${T}const fit = (s, n) => s.repeat(n);\nfit("z", 20);\n`],
    [
      "src/a.ts",
      "f({ a: 'b\\'s' } as any, x);\n",
      'f(\n  {\n    a: "b\'s",\n  } as any,\n  x\n)\n',
    ],
    ["src/a.ts", "", "f(s.replace(/>/g, 'x').replace(/`/g, 'y'));\n"],
    ["src/a.ts", "", "const f=()=>{return'a`';};\n"],
    ["src/pb.ts", "// @generated by x\n", "// @generated by x\nconst a = x as any;\n"],
    ["b.test.ts", "", "query.skip(10).only(1);\n"],
    ["src/routes.gen.ts", "", "const a = x as any;\n"],
    ["tsconfig.json", "", '{ "compilerOptions": { "noImplicitReturns": false } }'],
    ["invariants.md", "| a | b |\n", "| a   | b   |\n"],
  ])("no candidate: %s %j -> %j", (file, before, after) => {
    const root = repository(before === null ? {} : { [file]: before });
    write(root, { [file]: after });
    expect(scan(root)).toMatchObject({ code: 0, out: "no weakening candidate\n" });
  });
});

describe("F2: weakening-scan reads every changed file", () => {
  const CAST = "export const a = 1 as any;\n";

  test.each(["src/new.ts", "src/my file.ts", "src/\u00e9.ts"])("%s, new or changed", (file) => {
    const fresh = repository({});
    write(fresh, { [file]: CAST });
    expect(scan(fresh).out).toContain(`type check bypassed: ${file}:1`);
    const changed = repository({ [file]: "" });
    write(changed, { [file]: CAST });
    expect(scan(changed).out).toContain(`type check bypassed: ${file}:1`);
  });

  const settings = { "color.ui": "always", "diff.external": "false", "diff.relative": "true" };
  test.each(Object.entries(settings))("with %s=%s, from a subfolder", (key, value) => {
    const root = repository({ "src/a.ts": "", "tests/a.test.ts": T });
    git(root, "config", key, value);
    write(root, { "src/a.ts": CAST });
    expect(scan(join(root, "tests")).out).toContain("src/a.ts:1");
  });

  test.each([
    ["tests/\u00e9.test.ts", T],
    ["a.test-d.ts", ""],
    ["src/login.ts", T],
    ["src/types.check.ts", "// @ts-expect-error no\nf(1);\n"],
    ["tsconfig.json", '{ "compilerOptions": {} }'],
  ])("%s deleted", (file, text) => {
    const root = repository({ [file]: text });
    rmSync(join(root, file));
    const ran = scan(root);
    expect(`${ran.code} ${ran.out}`).toMatch(/^1 .*(deleted|removed)/);
  });

  test("a renamed test is compared with its old text; under a name no runner reads it is gone", () => {
    const root = repository({ "a.test.ts": T.repeat(9) });
    git(root, "mv", "a.test.ts", "b.test.ts");
    expect(scan(root).code).toBe(0);
    write(root, { "b.test.ts": T.repeat(8) });
    expect(scan(root).out).toContain("tests removed: b.test.ts");
    git(root, "mv", "b.test.ts", "b.ts");
    expect(scan(root).out).toContain("test file deleted: a.test.ts");
  });
});

/** A repository with one confirmed path that owns src/orders. */
function locked(command = "true", owners: readonly string[] = ["src/orders"]): string {
  const entry = { id: "p", title: "t", owners, proofs: ["proof.md"], journey: "proof.md" };
  return repository({
    "verification/paths.json": JSON.stringify({ paths: [{ ...entry, run: command }] }),
    "proof.md": "x",
    "src/orders/a.ts": "1\n",
    "src/orders/.rules/b.ts": "2\n",
  });
}
const lock = (root: string, ...args: string[]) => run("drift-lock.ts", args, root);

describe("F3: the digest of drift-lock", () => {
  test.each([[["src/orders"]], [["src/**/*.ts"]], [["."]], [["./"]]])("of %j", (owners) => {
    const root = locked("true", owners);
    expect(lock(root, "--confirm", "p").code).toBe(0);
    expect(lock(root).code).toBe(0);
    write(root, { "src/orders/a.ts": "1\r\n" });
    expect(lock(root).code).toBe(0);
    write(root, { "src/orders/.rules/b.ts": "3\n" });
    const ran = lock(root);
    expect(ran.code).toBe(1);
    expect(ran.out).toContain("DRIFTED");
  });

  test("is not written when the owner files change while the proofs run", () => {
    const root = locked("echo 9 >> src/orders/a.ts");
    expect(lock(root, "--confirm", "p").code).toBe(1);
    expect(lock(root).out).toContain("UNCONFIRMED");
  });

  test("a broken link is a finding with the id of the path, and a loop ends", () => {
    const root = locked();
    symlinkSync("..", join(root, "src/orders/loop"));
    expect(lock(root, "--confirm", "p").code).toBe(0);
    symlinkSync("/none", join(root, "src/orders/dead.ts"));
    const ran = lock(root);
    expect(ran.code).toBe(1);
    expect(ran.out).toMatch(/^BROKEN +p: /);
  });
});

test.each([
  ["deleted", (root: string) => rmSync(join(root, "src/orders/a.ts"))],
  ["moved away", (root: string) => renameSync(join(root, "src/orders/a.ts"), join(root, "b.ts"))],
  ["\u00e9", (root: string) => write(root, { "src/orders/\u00e9.ts": "1\n" })],
])("F4: an owner file that is %s selects its path", (_name, change) => {
  const root = locked();
  change(root);
  expect(lock(root, "--base", "HEAD").out).toContain("p\ttrue");
  expect(lock(root, "--touched", "src/orders/gone.ts").out).toContain("p\ttrue");
  expect(lock(root, "--touched", "src/other.ts").out).toContain("no critical path");
});

/** A project with one protocol, a Quint that answers `answer` and a Java of that version. */
function models(answer: string, java = "25.0.1", fields: Files = {}) {
  const root = mkdtempSync(join(scratch, "m-"));
  const same = { file: "m.qnt", main: "m", name: "n", maxSteps: 1, ...fields };
  const checks = [
    { ...same, id: "i", kind: "invariant" },
    { ...same, id: "c", kind: "control", guards: "i" },
    { ...same, id: "w", kind: "witness", guards: "i" },
  ];
  write(root, {
    "node_modules/@informalsystems/quint/dist/src/cli.js": answer,
    "bin/java": `#!/bin/sh\necho 'openjdk version "${java}"' >&2\n`,
    "app/verification/p/m.qnt": "",
    "app/verification/p/checks.json": JSON.stringify({ checks }),
  });
  chmodSync(join(root, "bin/java"), 0o755);
  const verify = () =>
    run("verify-models.ts", ["--save-traces"], join(root, "app"), join(root, "bin"));
  return { root, verify };
}
const FAIL = 'console.log("[violation] Found an issue");process.exit(1);';

describe("F5: verify-models", () => {
  test("a deadlock is INCONCLUSIVE for every kind of check", () => {
    const ran = models(`console.log("error: reached a deadlock");${FAIL}`).verify();
    expect(ran.out.match(/^INCONCLUSIVE/gm)).toHaveLength(3);
    expect(ran.code).toBe(1);
  });

  test("a check without an answer is run again; Quint is found in the folder above", () => {
    const flaky = `const fs = require("fs"), a = process.argv.join().includes("--out-itf");
      if (!fs.existsSync("seen")) { fs.writeFileSync("seen", ""); process.exit(1); }
      if (!a) { console.log("[ok]"); process.exit(0); } ${FAIL}`;
    expect(models(flaky).verify()).toMatchObject({ code: 0 });
  });

  test.each<[says: string, java: string, files: Files]>([
    ["found 11", "11.0.2", {}],
    ["found 8", "1.8.0_392", {}],
    ["k has no checks.json", "17", { "app/verification/k/k.qnt": "" }],
    ["a/b/checks.json is not read", "17", { "app/verification/a/b/checks.json": "{}" }],
  ])("exit 2: %s", (says, java, files) => {
    const { root, verify } = models(FAIL, java);
    write(root, files);
    const ran = verify();
    expect(ran.code).toBe(2);
    expect(ran.err).toContain(says);
  });

  test("a folder of shared definitions needs no checks.json", () => {
    const { root, verify } = models(FAIL);
    write(root, {
      "app/verification/lib/t.qnt": "",
      "app/verification/p/m.qnt": 'import t.* from "../lib/t"',
    });
    expect(verify().err).toBe("");
  });
});

describe("F6: verify-models", () => {
  const answer = `if (!process.argv.includes("--out-itf")) { console.log("[ok]"); process.exit(0); } ${FAIL}`;
  /** A protocol p with a model in a folder, a link to it, a link that leaves p, and a neighbour. */
  const verifyWith = (fields: Files) => {
    const { root, verify } = models(answer, "17", fields);
    write(root, {
      "app/out.qnt": "",
      "app/verification/lib/m.qnt": "",
      "app/verification/p/m.qnt": 'import m.* from "../lib/m"',
      "app/verification/p/deep/m.qnt": "",
    });
    symlinkSync("../../out.qnt", join(root, "app/verification/p/link.qnt"));
    symlinkSync("deep/m.qnt", join(root, "app/verification/p/inside.qnt"));
    return verify();
  };

  test.each<[field: string, value: string, says: string]>([
    ["file", "../../out.qnt", "lies outside the folder p"],
    ["file", "../lib/m.qnt", "lies outside the folder p"],
    ["file", "deep/../../../out.qnt", "lies outside the folder p"],
    ["file", "link.qnt", "lies outside the folder p"],
    ["file", ".", "lies outside the folder p"],
    ["main", "--out=x", "must not start with a hyphen"],
    ["main", " -h", "must not start with a hyphen"],
    ["name", "--init", "must not start with a hyphen"],
  ])("%s %s is exit 2", (field, value, says) => {
    const ran = verifyWith({ [field]: value });
    expect([ran.code, ran.out]).toEqual([2, ""]);
    expect(ran.err).toContain(says);
  });

  test.each<[field: string, value: string]>([
    ["file", "deep/m.qnt"],
    ["file", "./deep/../m.qnt"],
    ["file", "inside.qnt"],
    ["main", "a::b"],
    ["name", "not(a) or b - 1 == 0"],
  ])("%s %s is run", (field, value) => {
    expect(verifyWith({ [field]: value })).toMatchObject({ code: 0, err: "" });
  });
});

test.each(["-a", "--all", "^HEAD", "HEAD..HEAD", "nowhere"])("F7: --base %s", (ref) => {
  const root = locked();
  write(root, { "src/orders/a.ts": "2\n" });
  const says = ref === "--all" ? "--base needs a value" : ref;
  for (const script of ["weakening-scan.ts", "drift-lock.ts"]) {
    const { code, out, err } = run(script, ["--base", ref], root);
    expect([script, code, out]).toEqual([script, 2, ""]);
    expect(err).toContain(says);
    expect(err).not.toContain("merge-base");
    expect(run(script, ["--base", "HEAD"], root).err).toBe("");
  }
});
