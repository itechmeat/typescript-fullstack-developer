/**
 * Laws and controls for the scripts of this skill that read source text
 * or guard a pass.
 *
 * Statements:
 *   S1  Text that is not code (comments, strings, template text, regular
 *       expressions) never changes what a scanner reports, whatever it
 *       contains.
 *   S2  Code inside `${ }` of a template literal is code: an escape there
 *       is counted.
 *   S3  A check never passes on nothing: a configuration or a registry that
 *       names no file is an error. The table of every script on an empty
 *       folder is tests/empty-input.test.ts.
 *   S4  The digest of a critical path does not depend on the order in
 *       which its files were created, and changes when any owner file
 *       changes.
 *   S5  An exception that matches nothing is a finding: layer-check reports
 *       every "ignore" pattern that matches no file it would scan, and no
 *       pattern that matches one.
 *   S6  A door is the folder that the pattern names and no folder below it:
 *       layer-check lets the files of one module import each other at every
 *       depth, and reports an import of an inner file from outside.
 *   S7  A slash after a template literal divides, and after "${" it starts
 *       a regular expression; the code behind it is still scanned.
 *   S8  suppression-scan: a directive is reported in every file but a
 *       generated one (*.gen.ts, *.gen.tsx), and the number of generated
 *       files left out is printed. A tree of generated files only is an
 *       input error.
 *
 *   S9  app-probe: malformed JSON passes only when the route has read it, and
 *       a preflight that breaks is no refusal of a foreign origin.
 *
 * Run from a scratch project that has fast-check installed:
 *   cp -r <skill>/tests . && SKILL_ROOT=<skill> bun test tests
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import * as fc from "fast-check";

const SKILL = resolve(process.env["SKILL_ROOT"] ?? join(import.meta.dir, ".."));
const script = (path: string): string => join(SKILL, "scripts", path);

interface Ran {
  readonly code: number | null;
  readonly out: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The `counts` field of the JSON a scan printed. */
function countsOf(out: string): unknown {
  const parsed: unknown = JSON.parse(out);
  if (!isRecord(parsed)) throw new Error(`not a JSON object: ${out}`);
  return parsed["counts"];
}

function bun(file: string, args: readonly string[], cwd: string): Ran {
  const run = spawnSync(process.execPath, [file, ...args], { cwd, encoding: "utf8" });
  return { code: run.status, out: `${run.stdout}${run.stderr}` };
}

let scratch = "";
beforeAll(() => {
  // Inside the project that runs the tests, never in a shared temp folder.
  scratch = mkdtempSync(join(process.cwd(), ".skill-tests-"));
});
afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

let counter = 0;
function project(files: Readonly<Record<string, string>>): string {
  counter += 1;
  const root = join(scratch, `p${counter}`);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

/** Text that looks like a violation and sits where code is not: the scanners must not see it. */
const BAIT = [
  'import x from "../adapters/repo.ts"',
  "const y = value as any",
  "thing!.field",
  "// @ts-ignore",
  "export * from '../adapters/repo.ts'",
  "/* not closed",
  "`",
  '"',
  "${",
];
const bait = fc.constantFrom(...BAIT);
// A bait placed in a container must not be able to end the container.
const without = (text: string, banned: readonly string[]): string =>
  banned.reduce((kept, piece) => kept.split(piece).join(" "), text);

const noise: fc.Arbitrary<string> = fc.oneof(
  bait.map((text) => `// ${without(text, ["\n"])}\n`),
  bait.map((text) => `/* ${without(text, ["*/"])} */\n`),
  bait.map((text) => `const s$ = "${without(text, ['"', "\\", "\n"])}";\n`),
  bait.map((text) => `const t$ = '${without(text, ["'", "\\", "\n"])}';\n`),
  bait.map((text) => `const u$ = \`${without(text, ["`", "\\", "${"])}\`;\n`),
  bait.map(
    (text) =>
      `const r$ = /${without(text, ["/", "\\", "\n", "[", "]", "*", "(", ")", "?", "+", "{", "}", "$", "|"])}x/;\n`,
  ),
);
/** Each noise line declares a name; numbering keeps the names apart. */
const numbered = (lines: readonly string[]): string =>
  lines.map((line, index) => line.replace("$", String(index))).join("");

const RUNS = { numRuns: 25 };

describe("S1: text that is not code does not change a scan", () => {
  const layers = JSON.stringify({
    include: ["src"],
    layers: [
      { name: "domain", paths: ["src/domain"] },
      { name: "adapters", paths: ["src/adapters"] },
    ],
  });
  const clean = "export const total = (a: number, b: number): number => a + b;\n";

  test("layer-check: a clean lower layer stays clean under any noise", async () => {
    await fc.assert(
      fc.property(fc.array(noise, { maxLength: 8 }), (lines) => {
        const root = project({
          "layers.json": layers,
          "src/domain/total.ts": `${numbered(lines)}${clean}`,
          "src/adapters/repo.ts":
            'import { total } from "../domain/total.ts";\nexport const r = total;\n',
        });
        const ran = bun(script("quality-gates/layer-check.ts"), [], root);
        expect(ran.out).toContain("ok: no finding");
        expect(ran.code).toBe(0);
      }),
      RUNS,
    );
  });

  test("layer-check control: the same import written as code is reported", () => {
    const root = project({
      "layers.json": layers,
      "src/domain/total.ts": `import type { Repo } from "../adapters/repo.ts";\n${clean}export type R = Repo;\n`,
      "src/adapters/repo.ts": "export interface Repo { save(): void }\n",
    });
    const ran = bun(script("quality-gates/layer-check.ts"), [], root);
    expect(ran.code).toBe(1);
    expect(ran.out).toContain("UPWARD");
    expect(ran.out).toContain("type-only");
  });

  test("escape-hatch-scan: the counts of a file are the same with and without noise", async () => {
    const code =
      "export const first = (xs: readonly number[]): number => (xs[0] as number) + xs.length;\n";
    const baseline = bun(
      script("typescript/escape-hatch-scan.ts"),
      ["src", "--json"],
      project({ "src/a.ts": code }),
    );
    const expected = JSON.stringify(countsOf(baseline.out));
    expect(expected).toContain('"cast":1');
    await fc.assert(
      fc.property(fc.array(noise, { maxLength: 8 }), (lines) => {
        // Comment noise is left out here: a comment that holds a suppression marker is a real finding of this scan.
        const quiet = lines.filter((line) => !line.startsWith("//") && !line.startsWith("/*"));
        const root = project({ "src/a.ts": `${numbered(quiet)}${code}` });
        const ran = bun(script("typescript/escape-hatch-scan.ts"), ["src", "--json"], root);
        expect(JSON.stringify(countsOf(ran.out))).toBe(expected);
      }),
      RUNS,
    );
  });
});

describe("S2: code inside a template expression is code", () => {
  test("escape-hatch-scan counts a cast inside ${ }", () => {
    const root = project({
      "src/a.ts":
        "declare const v: unknown;\nexport const s = `id ${(v as string).length} as number`;\n",
    });
    const ran = bun(script("typescript/escape-hatch-scan.ts"), ["src", "--json"], root);
    const counts = countsOf(ran.out);
    expect(isRecord(counts) ? counts["cast"] : undefined).toBe(1);
  });
});

describe("S7: a slash next to a template literal is read as what it is", () => {
  // After a template literal a slash divides; after "${" it starts a regular
  // expression. Read the wrong way round, the rest of the line is skipped.
  const lines = [
    "[`4` / 2, HIT];",
    "[`${1}` / 2, HIT];",
    'tag`${/"/.test("a")}` + [HIT];',
    'tag`${/`/.test("a")}` + [HIT];',
    'tag`a${1}b${/["/]/.test("a")}` + [HIT];',
  ];

  for (const line of lines) {
    test(`layer-check, slice-graph and escape-hatch-scan see the code after ${line}`, () => {
      const layered = project({
        "layers.json": JSON.stringify({
          include: ["src"],
          layers: [
            { name: "low", paths: ["src/a"] },
            { name: "high", paths: ["src/b"] },
          ],
        }),
        "src/a/a.ts": `export const y = ${line.replace("HIT", 'import("../b/b.ts")')}\n`,
        "src/b/b.ts": "export const b = 1;\n",
      });
      const layers = bun(script("quality-gates/layer-check.ts"), [], layered);
      expect(layers.out).toContain("UPWARD");
      expect(layers.code).toBe(1);

      const sliced = project({
        "architecture.json": JSON.stringify({
          packages: { app: { path: ".", kind: "app", uses: [] } },
          slices: [{ root: "src", uses: { a: [], b: [] } }],
        }),
        "src/a/index.ts": `export const y = ${line.replace("HIT", 'import("../b/index.ts")')}\n`,
        "src/b/index.ts": "export const b = 1;\n",
      });
      const slices = bun(script("architecture/slice-graph.ts"), [], sliced);
      expect(slices.out).toContain("undeclared-use");
      expect(slices.code).toBe(1);

      const cast = project({
        "src/a.ts": `export const y = ${line.replace("HIT", "v as string")}\n`,
      });
      const counts = countsOf(
        bun(script("typescript/escape-hatch-scan.ts"), ["src", "--json"], cast).out,
      );
      expect(isRecord(counts) ? counts["cast"] : undefined).toBe(1);
    });

    test(`mutation-sample finds the operator after ${line}`, () => {
      const root = project({ "a.ts": `export const y = ${line.replace("HIT", "n === 3")}\n` });
      const ran = bun(
        script("methodology/mutation-sample.ts"),
        ["--file", "a.ts", "--test", "true", "--dry-run", "--count", "50"],
        root,
      );
      expect(ran.out).toContain("===");
      expect(ran.code).toBe(0);
    });
  }
});

describe("S3: no pass on nothing", () => {
  test("layer-check refuses a configuration that scans no file", () => {
    const root = project({
      "layers.json": JSON.stringify({ include: ["src"], layers: [{ name: "a", paths: ["src"] }] }),
      "src/readme.md": "x",
    });
    const ran = bun(script("quality-gates/layer-check.ts"), [], root);
    expect(ran.code).toBe(2);
    expect(ran.out).toContain("no TypeScript file to scan");
  });

  test("layer-check refuses a layer that matches no file", () => {
    const root = project({
      "layers.json": JSON.stringify({
        include: ["src"],
        layers: [{ name: "a", paths: ["src/ghost"] }],
      }),
      "src/a.ts": "export const a = 1;\n",
    });
    expect(bun(script("quality-gates/layer-check.ts"), [], root).code).toBe(2);
  });

  test("drift-lock refuses an empty registry and an owner pattern that matches nothing", () => {
    const empty = project({ "verification/paths.json": JSON.stringify({ paths: [] }) });
    expect(bun(script("formal-verification/drift-lock.ts"), [], empty).code).toBe(2);
    const ghost = project({
      "verification/paths.json": JSON.stringify({
        paths: [
          {
            id: "p",
            title: "t",
            owners: ["src/ghost"],
            proofs: ["proof.md"],
            journey: "proof.md",
            run: "true",
          },
        ],
      }),
      "proof.md": "x",
    });
    const ran = bun(script("formal-verification/drift-lock.ts"), [], ghost);
    expect(ran.code).toBe(1);
    expect(ran.out).toContain("BROKEN");
  });

  test("mutation-sample refuses a test command that fails before any edit, and leaves the file as it was", async () => {
    const root = project({ "a.ts": "export const f = (n: number): boolean => n > 0;\n" });
    const ran = bun(
      script("methodology/mutation-sample.ts"),
      ["--file", "a.ts", "--test", "false"],
      root,
    );
    expect(ran.code).toBe(2);
    await expect(Bun.file(join(root, "a.ts")).text()).resolves.toBe(
      "export const f = (n: number): boolean => n > 0;\n",
    );
  });
});

describe("S5: an exception that matches nothing is a finding", () => {
  /** The patterns of the stale-ignore findings in the JSON that layer-check printed. */
  function staleIgnores(out: string): string[] {
    const parsed: unknown = JSON.parse(out);
    if (!isRecord(parsed) || !Array.isArray(parsed["findings"]))
      throw new Error(`no findings: ${out}`);
    const patterns: string[] = [];
    for (const finding of parsed["findings"]) {
      if (!isRecord(finding) || finding["kind"] !== "stale-ignore") continue;
      const detail = finding["detail"];
      if (typeof detail !== "string") throw new Error("a finding without detail");
      patterns.push(detail.split(" ")[0] ?? "");
    }
    return patterns.toSorted();
  }

  test("layer-check reports each ignore pattern that matches no file, and only those", async () => {
    const names = ["one", "two", "three"];
    const generated = (name: string): string => `src/generated/${name}.ts`;
    await fc.assert(
      fc.property(fc.subarray(names), fc.subarray(names, { minLength: 1 }), (present, ignored) => {
        const root = project({
          "layers.json": JSON.stringify({
            include: ["src"],
            ignore: ignored.map(generated),
            layers: [{ name: "a", paths: ["src"] }],
          }),
          "src/a.ts": "export const a = 1;\n",
          ...Object.fromEntries(present.map((name) => [generated(name), "export {};\n"])),
        });
        const ran = bun(script("quality-gates/layer-check.ts"), ["--json"], root);
        const stale = ignored.filter((name) => !present.includes(name)).map(generated);
        expect(ran.code).toBe(stale.length > 0 ? 1 : 0);
        expect(staleIgnores(ran.out)).toEqual(stale.toSorted());
      }),
      { numRuns: 30 },
    );
  });
});

describe("S4: the digest of a critical path", () => {
  const registry = JSON.stringify({
    paths: [
      {
        id: "p",
        title: "t",
        owners: ["src"],
        proofs: ["proof.md"],
        journey: "proof.md",
        run: "true",
      },
    ],
  });
  const names = fc.uniqueArray(fc.stringMatching(/^[a-z]{1,6}$/), { minLength: 2, maxLength: 5 });
  const digestOf = (root: string): string => {
    const confirmed = bun(script("formal-verification/drift-lock.ts"), ["--confirm", "p"], root);
    expect(confirmed.code).toBe(0);
    return /sha256:[0-9a-f]{64}/.exec(confirmed.out)?.[0] ?? "";
  };

  test("does not depend on the order in which the files were written", async () => {
    await fc.assert(
      fc.property(names, (files) => {
        const entries = files.map(
          (name) => [`src/${name}.ts`, `export const ${name} = "${name}";\n`] as const,
        );
        const forward = project({
          "verification/paths.json": registry,
          "proof.md": "x",
          ...Object.fromEntries(entries),
        });
        const backward = project({
          "verification/paths.json": registry,
          "proof.md": "x",
          ...Object.fromEntries(entries.toReversed()),
        });
        expect(digestOf(forward)).toBe(digestOf(backward));
      }),
      { numRuns: 10 },
    );
  });

  test("a change of any owner file is reported as drift, and a change of a proof is not", async () => {
    await fc.assert(
      fc.property(names, fc.nat(), (files, pick) => {
        const entries = Object.fromEntries(
          files.map((name) => [`src/${name}.ts`, `export const ${name} = 1;\n`]),
        );
        const root = project({ "verification/paths.json": registry, "proof.md": "x", ...entries });
        digestOf(root);
        expect(bun(script("formal-verification/drift-lock.ts"), [], root).code).toBe(0);
        writeFileSync(join(root, "proof.md"), "a better proof");
        expect(bun(script("formal-verification/drift-lock.ts"), [], root).code).toBe(0);
        const changed = files[pick % files.length];
        if (changed === undefined) throw new Error("names has at least two entries");
        writeFileSync(join(root, `src/${changed}.ts`), `export const ${changed} = 2;\n`);
        const ran = bun(script("formal-verification/drift-lock.ts"), [], root);
        expect(ran.code).toBe(1);
        expect(ran.out).toContain("DRIFTED");
      }),
      { numRuns: 10 },
    );
  });
});

describe("S8: a generated file is skipped, and counted", () => {
  test("suppression-scan: over any mix of files, in the tree and in a change", async () => {
    const scan = script("lint-format/suppression-scan.ts");
    const endings = fc.constantFrom(".ts", ".tsx", ".gen.ts", ".gen.tsx", ".gen.css", "gen.ts");
    const files = fc.uniqueArray(endings, { minLength: 1 });
    await fc.assert(
      fc.property(files, fc.boolean(), (names, isChange) => {
        const root = project(
          Object.fromEntries(names.map((name) => [`src/a${name}`, "/* eslint-disable */\n"])),
        );
        const args = isChange ? ["--base", "HEAD"] : ["src"];
        if (isChange) {
          const git = (...words: string[]) => spawnSync("git", words, { cwd: root });
          const who = ["-c", "user.name=t", "-c", "user.email=t@t.invalid"];
          git("init", "-q");
          git(...who, "commit", "-q", "--allow-empty", "-m", "start");
        }
        const isGenerated = (name: string) => name === ".gen.ts" || name === ".gen.tsx";
        const read = names.filter((name) => !isGenerated(name));
        const ran = bun(scan, args, root);
        expect(ran.code).toBe(read.length === 0 ? 2 : 1);
        for (const name of names)
          expect(ran.out.includes(`src/a${name}:1: eslint-disable`)).toBe(!isGenerated(name));
        const skipped = names.length - read.length;
        if (read.length > 0)
          expect(ran.out.includes(`${skipped} generated file(s) skipped`)).toBe(skipped > 0);
      }),
      { numRuns: 30 },
    );
  });
});

describe("S9: the .gitignore of a repository holds in its packages", () => {
  test("vite-audit: read from every folder up to the repository, and from none above it", () => {
    const vite = { "package.json": '{ "devDependencies": { "vite": "8.4.6" } }' };
    const missing = (files: Readonly<Record<string, string>>, at: string): boolean =>
      bun(script("vite/vite-audit.ts"), ["--root", "."], join(project(files), at)).out.includes(
        "gitignore-dist",
      );
    const inPackage = { "repo/.git/HEAD": "", "repo/apps/web/package.json": vite["package.json"] };
    expect(missing({ ...inPackage, "repo/.gitignore": "dist/\n" }, "repo/apps/web")).toBe(false);
    expect(missing({ ...inPackage, "repo/.gitignore": "" }, "repo/apps/web")).toBe(true);
    expect(missing({ ...inPackage, ".gitignore": "dist/\n" }, "repo/apps/web")).toBe(true);
  });
});

describe("S10: a journey through the running system is a test", () => {
  test.each([
    ["zod/border-scan.ts", ["."], "env-read"],
    ["hono/hono-audit.ts", ["--root", "."], "process-env-in-app"],
  ] as const)("%s allows it to read the environment, and no other file", (path, args, rule) => {
    const read = `import { Hono } from "hono";\nexport const x = [Hono, process.env.X];\n`;
    const reported = (file: string): boolean =>
      bun(script(path), args, project({ "package.json": "{}", [file]: read })).out.includes(rule);
    expect(reported("src/journey.ts")).toBe(true);
    expect(reported("src/a.journey.ts")).toBe(false);
    expect(reported("e2e/driver.ts")).toBe(false);
  });
});

describe("S6: a door is the folder that the pattern names", () => {
  test("layer-check: free inside the module, the door from outside, at every depth", async () => {
    const depth = fc.array(fc.constantFrom("domain", "adapters", "x"), { maxLength: 3 });
    await fc.assert(
      fc.property(depth, depth, fc.boolean(), (from, to, isOutside) => {
        const inner = ["src/features/one", ...to, "inner.ts"].join("/");
        const user = isOutside
          ? "src/features/two/user.ts"
          : ["src/features/one", ...from, "user.ts"].join("/");
        const up = "../".repeat(user.split("/").length - 1);
        const root = project({
          "layers.json": JSON.stringify({
            include: ["src"],
            layers: [{ name: "all", paths: ["src"] }],
            doors: ["src/features/*"],
          }),
          [inner]: "export const a = 1;\n",
          [user]: `import { a } from "${up}${inner}";\nexport const b = a;\n`,
        });
        const ran = bun(script("quality-gates/layer-check.ts"), [], root);
        expect(ran.out.includes("PAST-DOOR")).toBe(isOutside);
        expect(ran.code).toBe(isOutside ? 1 : 0);
      }),
      { numRuns: 40 },
    );
  });
});

test.each([
  { posts: 400, preflight: 204, code: 0, says: "PASS  malformed-json" },
  { posts: 401, preflight: 204, code: 0, says: "SKIP  malformed-json" },
  { posts: 500, preflight: 204, code: 1, says: "FAIL  malformed-json" },
  { posts: 400, preflight: 500, code: 1, says: "FAIL  cors-foreign" },
])("S9 a POST that answers $posts, a preflight that answers $preflight: $says", (row) => {
  const root = project({
    "app.js": `
const SECURE = { "x-content-type-options": "nosniff", "strict-transport-security": "max-age=1",
  "x-frame-options": "DENY", "referrer-policy": "no-referrer", allow: "POST" };
const answer = (status) =>
  Response.json({ error: { code: "x", message: "x" } }, { status, headers: SECURE });
export default {
  routes: [{ method: "POST", path: "/items" }],
  request: (url, { method = "GET", body = "" } = {}) => {
    if (!url.endsWith("/items")) return answer(404);
    if (method === "OPTIONS") return new Response(null, { status: ${row.preflight} });
    if (method !== "POST") return answer(405);
    return answer(body.length > 1000 ? 413 : ${row.posts});
  },
};
`,
  });
  const ran = bun(script("hono/app-probe.ts"), ["app.js", "--max-body", "2000"], root);
  expect(ran.out).toContain(row.says);
  expect(ran.code).toBe(row.code);
});
