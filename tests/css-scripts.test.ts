/**
 * Laws and controls for the scripts of the topic `css`.
 *
 * Statements:
 *   C1  Text inside a comment or a string never becomes a block or a
 *       declaration of the shared CSS reader, whatever the text is.
 *   C2  For every stylesheet built from known rules, css-audit reports the
 *       same findings on the same lines when comments are inserted between
 *       declarations and when the contents of strings change.
 *   C3  For every set of rules, module-types finds the same class names
 *       whatever the order of the rules, and never a name that only appears
 *       inside :global(...), a comment or a string.
 *   C4  For every valid input, each step fluid-scale prints is its smallest
 *       value at --min-width and its largest at --max-width, and a type step
 *       is reported (exit 1) exactly when it grows more than 2.5 times.
 *   C5  css-audit suggests a token for a raw value only on a property of
 *       the token's family: a type step on font-size, a space on margins,
 *       paddings, gaps, insets and sizes, a radius on border-radius, a
 *       duration on transitions and animations.
 *   C6  An ignore marker of css-audit that silences no finding is an error
 *       (ignore-unused), and a marker that silences one is not.
 *
 * That no script passes on nothing is the table of tests/empty-input.test.ts.
 *
 * Run from a scratch project that has fast-check installed:
 *   cp -r <skill>/tests . && SKILL_ROOT=<skill> bun test tests/css-scripts.test.ts
 */

import { afterAll, beforeAll, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import * as fc from "fast-check";

const SKILL = resolve(process.env["SKILL_ROOT"] ?? join(import.meta.dir, ".."));
const script = (name: string): string => join(SKILL, "scripts/css", name);
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** An exported function of a script that takes one string; what it returns is checked by its caller. */
function exported(module: unknown, name: string): (source: string) => unknown {
  const value: unknown = isRecord(module) ? module[name] : undefined;
  if (typeof value !== "function") throw new Error(`the script exports no function ${name}`);
  return (source: string): unknown => Reflect.apply(value, undefined, [source]);
}

interface Parsed {
  blocks: unknown[];
  declarations: { property: string; value: string }[];
}

function readParsed(value: unknown): Parsed {
  if (!isRecord(value)) throw new Error("parse returned no object");
  const { blocks, declarations } = value;
  if (!Array.isArray(blocks) || !Array.isArray(declarations))
    throw new Error("parse returned no blocks or declarations");
  return {
    blocks,
    declarations: declarations.map((item: unknown) => {
      if (
        !isRecord(item) ||
        typeof item["property"] !== "string" ||
        typeof item["value"] !== "string"
      )
        throw new Error("parse returned a declaration without property and value");
      return { property: item["property"], value: item["value"] };
    }),
  };
}

function readStrings(value: unknown): string[] {
  if (!Array.isArray(value)) throw new Error("classNames returned no list");
  return value.map((item: unknown) => {
    if (typeof item !== "string") throw new Error("classNames returned a name that is no string");
    return item;
  });
}

const parseSource = exported(await import(script("css-source.ts")), "parse");
const parse = (source: string): Parsed => readParsed(parseSource(source));
const classNamesSource = exported(await import(script("module-types.ts")), "classNames");
const classNames = (source: string): string[] => readStrings(classNamesSource(source));

interface AuditFinding {
  rule: string;
  line: number;
  message: string;
}

/** The findings of the JSON css-audit printed. */
function readFindings(out: string): AuditFinding[] {
  const parsed: unknown = JSON.parse(out);
  const findings = isRecord(parsed) ? parsed["findings"] : undefined;
  if (!Array.isArray(findings)) throw new Error(`no findings list in ${out}`);
  return findings.map((item: unknown) => {
    if (
      !isRecord(item) ||
      typeof item["rule"] !== "string" ||
      typeof item["line"] !== "number" ||
      typeof item["message"] !== "string"
    )
      throw new Error(`a finding without rule, line and message in ${out}`);
    return { rule: item["rule"], line: item["line"], message: item["message"] };
  });
}

interface Step {
  kind: string;
  minPx: number;
  maxPx: number;
  value: string;
  zoomRatio: number;
}

/** The steps of the JSON fluid-scale printed. */
function readSteps(out: string): Step[] {
  const parsed: unknown = JSON.parse(out);
  const steps = isRecord(parsed) ? parsed["steps"] : undefined;
  if (!Array.isArray(steps)) throw new Error(`no steps list in ${out}`);
  return steps.map((item: unknown) => {
    if (!isRecord(item)) throw new Error(`a step that is no object in ${out}`);
    const { kind, minPx, maxPx, value, zoomRatio } = item;
    if (
      typeof kind !== "string" ||
      typeof minPx !== "number" ||
      typeof maxPx !== "number" ||
      typeof value !== "string" ||
      typeof zoomRatio !== "number"
    )
      throw new Error(`a step without kind, minPx, maxPx, value and zoomRatio in ${out}`);
    return { kind, minPx, maxPx, value, zoomRatio };
  });
}

let scratch = "";
beforeAll(() => {
  // Inside the project that runs the tests, never in a shared temp folder.
  scratch = mkdtempSync(join(process.cwd(), ".css-scripts-"));
});
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const run = (name: string, args: readonly string[]) => {
  const result = spawnSync("bun", [script(name), ...args], { encoding: "utf8", cwd: scratch });
  return { code: result.status ?? -1, out: result.stdout, err: result.stderr };
};

// Text that looks like CSS: a reader that does not blank it finds rules in it.
const cssLike = fc.constantFrom(
  "!important",
  "#ff0000",
  "a; b: c",
  "} .x {",
  "{",
  "outline: none",
  "url(",
  ":has(",
  "@layer x;",
);
const mixed = fc
  .array(fc.oneof(fc.string({ maxLength: 8 }), cssLike), { maxLength: 6 })
  .map((parts) => parts.join(" "));
// Any such text without the closing sequence of a comment or a quote.
const commentText = mixed.map((text) => text.replaceAll("*/", "* /").replaceAll("\n", " "));
const stringText = mixed.map((text) => text.replace(/["\\\n]/g, " "));

test("C1: comments and strings never become blocks or declarations", async () => {
  await fc.assert(
    fc.property(commentText, stringText, (comment, inner) => {
      const onlyComment = parse(`/*${comment}*/`);
      expect(onlyComment.blocks).toHaveLength(0);
      expect(onlyComment.declarations).toHaveLength(0);
      const withString = parse(`.a { content: "${inner}"; }`);
      expect(withString.blocks).toHaveLength(1);
      expect(withString.declarations.map((d) => d.property)).toEqual(["content"]);
    }),
    { numRuns: 300 },
  );
});

// Rules that each trigger at least one finding, on one line each.
const RULES = [
  ".a { color: #f00 !important; }",
  ".b { outline: none; transition: all var(--duration-fast); }",
  ".c:focus { margin-left: 1rem; font-size: 14px; }",
  ".d:hover { height: 48px; z-index: 999; }",
  ".e { colr: red; }",
  '.f { content: "x"; min-height: 100vh; }',
  ".g { animation-timeline: view(); }",
];

test("C2: comments and string contents never change the findings of css-audit", async () => {
  const findings = (css: string): string[] => {
    const dir = join(scratch, `c2-${Math.random().toString(36).slice(2)}`);
    mkdirSync(dir);
    writeFileSync(join(dir, "probe.css"), css);
    const result = run("css-audit.ts", [dir, "--json", "--fail-on", "none"]);
    rmSync(dir, { recursive: true, force: true });
    expect(result.code).toBe(0);
    return readFindings(result.out)
      .map((f) => `${f.line}:${f.rule}`)
      .toSorted();
  };
  const base = findings(RULES.join("\n"));
  expect(base.length).toBeGreaterThan(RULES.length);
  await fc.assert(
    fc.property(
      fc.array(commentText, { minLength: RULES.length, maxLength: RULES.length }),
      stringText,
      (comments, inner) => {
        const decorated = RULES.map((rule, index) =>
          rule.replace("{ ", `{ /*${comments[index] ?? ""}*/ `).replace('"x"', `"${inner}"`),
        );
        expect(findings(decorated.join("\n"))).toEqual(base);
      },
    ),
    { numRuns: 25 },
  );
});

test("C3: class names do not depend on rule order and ignore :global, comments and strings", async () => {
  const name = fc.stringMatching(/^[a-z][a-z0-9-]{0,8}$/);
  await fc.assert(
    fc.property(fc.uniqueArray(name, { minLength: 1, maxLength: 6 }), name, (names, hidden) => {
      fc.pre(!names.includes(hidden));
      const rules = names.map((n) => `.${n} { color: var(--x); }`);
      const noise = `/* .${hidden} */ :global(.${hidden}) { content: ".${hidden}"; }`;
      const forward = classNames([noise, ...rules].join("\n"));
      const backward = classNames(rules.toReversed().concat(noise).join("\n"));
      expect(forward).toEqual(names.toSorted());
      expect(backward).toEqual(forward);
    }),
    { numRuns: 200 },
  );
});

test("C4: every step meets its bounds at the two widths, and the zoom limit decides the exit code", async () => {
  const evaluate = (value: string, width: number): number => {
    const clamp = /^clamp\(([\d.]+)rem, ([\d.]+)(?:vw|cqi) ([+-]) ([\d.]+)rem, ([\d.]+)rem\)$/.exec(
      value,
    );
    if (clamp === null) return Number.parseFloat(value) * 16;
    const [lower, slope, sign, intercept, upper] = [
      Number(clamp[1]),
      Number(clamp[2]),
      clamp[3],
      Number(clamp[4]),
      Number(clamp[5]),
    ];
    const preferred = (slope * width) / 100 + (sign === "+" ? 1 : -1) * intercept * 16;
    return Math.min(Math.max(preferred, lower * 16), upper * 16);
  };
  await fc.assert(
    fc.property(
      fc.integer({ min: 240, max: 800 }),
      fc.integer({ min: 200, max: 1600 }),
      fc.integer({ min: 12, max: 24 }),
      fc.integer({ min: 0, max: 8 }),
      fc.integer({ min: 105, max: 160 }),
      fc.integer({ min: 0, max: 30 }),
      (minWidth, extra, minSize, sizeGrowth, minRatio, ratioGrowth) => {
        const args = [
          "--min-width",
          String(minWidth),
          "--max-width",
          String(minWidth + extra),
          "--min-size",
          String(minSize),
          "--max-size",
          String(minSize + sizeGrowth),
          "--min-ratio",
          String(minRatio / 100),
          "--max-ratio",
          String((minRatio + ratioGrowth) / 100),
          "--json",
        ];
        const result = run("fluid-scale.ts", args);
        const steps = readSteps(result.out);
        for (const step of steps) {
          expect(Math.abs(evaluate(step.value, minWidth) - step.minPx)).toBeLessThan(0.05);
          expect(Math.abs(evaluate(step.value, minWidth + extra) - step.maxPx)).toBeLessThan(0.05);
        }
        const broken = steps.some((step) => step.kind === "type" && step.zoomRatio > 2.5);
        expect(result.code).toBe(broken ? 1 : 0);
      },
    ),
    // Just above the limit, and 2.5 in the report: the report and the exit code agree.
    { numRuns: 40, examples: [[240, 200, 13, 1, 109, 20]] },
  );
});

// One token of each family, with values no other token has.
const FAMILY_TOKENS = {
  type: ["--text-base", "1.0625rem"],
  space: ["--space-s", "1.1875rem"],
  radius: ["--radius", "0.625rem"],
  duration: ["--duration-normal", "210ms"],
} as const;
type Family = keyof typeof FAMILY_TOKENS;
const isFamily = (key: string): key is Family => Object.hasOwn(FAMILY_TOKENS, key);
const FAMILY_PROPERTIES: Readonly<Record<Family, readonly string[]>> = {
  type: ["font-size"],
  space: [
    "padding",
    "padding-inline",
    "margin-block-start",
    "gap",
    "row-gap",
    "inset-inline",
    "inline-size",
    "max-block-size",
    "--card-padding",
  ],
  radius: ["border-radius", "border-start-end-radius", "--button-radius"],
  duration: ["transition-duration", "animation-delay", "--panel-duration"],
};
const TOKEN_SHEET = `@layer tokens {\n  :root {\n${Object.values(FAMILY_TOKENS)
  .map(([name, value]) => `    ${name}: ${value};`)
  .join("\n")}\n  }\n}\n`;

function audit(files: Readonly<Record<string, string>>): {
  code: number;
  findings: AuditFinding[];
} {
  const dir = join(scratch, `audit-${Math.random().toString(36).slice(2)}`);
  mkdirSync(dir);
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  const result = run("css-audit.ts", [dir, "--json", "--fail-on", "error"]);
  rmSync(dir, { recursive: true, force: true });
  return {
    code: result.code,
    findings: readFindings(result.out),
  };
}

test("C5: a token is suggested only on a property of its family", async () => {
  const families = Object.keys(FAMILY_TOKENS).filter(isFamily);
  const pairs = families.flatMap((family) =>
    FAMILY_PROPERTIES[family].map((property) => [family, property] as const),
  );
  await fc.assert(
    fc.property(
      fc.constantFrom(...families),
      fc.constantFrom(...pairs),
      (tokenFamily, [propertyFamily, property]) => {
        const [name, value] = FAMILY_TOKENS[tokenFamily];
        const suggested = audit({
          "tokens.css": TOKEN_SHEET,
          "probe.css": `.a {\n  ${property}: ${value};\n}\n`,
        }).findings.filter((finding) => finding.rule === "raw-value-has-token");
        if (tokenFamily === propertyFamily)
          expect(suggested.map((finding) => finding.message)).toEqual<unknown[]>([
            expect.stringContaining(`${value} is ${name}`),
          ]);
        else expect(suggested).toEqual([]);
      },
    ),
    { numRuns: 60 },
  );
});

test("C5 control: a value inside a shorthand of the family is still found", () => {
  const found = audit({
    "tokens.css": TOKEN_SHEET,
    "probe.css":
      ".a {\n  transition: opacity 210ms ease;\n  padding: 0 1.1875rem;\n  font: 600 1.0625rem/1.2 serif;\n}\n",
  })
    .findings.filter((finding) => finding.rule === "raw-value-has-token")
    .map((finding) => finding.line);
  expect(found).toEqual([2, 3, 4]);
});

test("C6: an ignore marker that silences nothing is an error, one that silences a finding is not", async () => {
  const rules = ["outline-none", "important", "raw-colour", "transition-all"] as const;
  const lines = [
    ".a { outline: none; }",
    ".b { margin-block: 0 !important; }",
    ".c { color: #123456; }",
    ".d { transition: all var(--duration-fast); }",
  ];
  await fc.assert(
    fc.property(
      fc.constantFrom(0, 1, 2, 3),
      fc.constantFrom(0, 1, 2, 3),
      fc.boolean(),
      (target, rule, above) => {
        const marker = `/* css-audit-ignore ${rules[rule]}: accepted in this test */`;
        // A blank line between the rules: a marker reaches its own line and the next one only.
        const sheet = lines
          .map((line, index) =>
            index !== target ? line : above ? `${marker}\n${line}` : `${line} ${marker}`,
          )
          .join("\n\n");
        const result = audit({ "probe.css": `${sheet}\n` });
        const markerLine =
          sheet.split("\n").findIndex((line) => line.includes("css-audit-ignore")) + 1;
        const cssLine = above ? markerLine + 1 : markerLine;
        const unused = result.findings
          .filter((finding) => finding.rule === "ignore-unused")
          .map((finding) => finding.line);
        if (target === rule) {
          expect(unused).toEqual([]);
          expect(
            result.findings
              .filter((finding) => finding.line === cssLine)
              .map((finding) => finding.rule),
          ).not.toContain(rules[rule]);
        } else {
          expect(unused).toEqual([markerLine]);
          expect(result.code).toBe(1);
        }
      },
    ),
    { numRuns: 40 },
  );
});

test("C6 control: a marker without a reason is an error and silences nothing", () => {
  const result = audit({
    "probe.css": "/* css-audit-ignore outline-none */\n.a { outline: none; }\n",
  });
  expect(result.findings.map((finding) => `${finding.line}:${finding.rule}`).toSorted()).toEqual([
    "1:ignore-without-reason",
    "2:outline-none",
  ]);
  expect(result.code).toBe(1);
});
