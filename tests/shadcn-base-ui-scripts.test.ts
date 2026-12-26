/**
 * Laws and controls for the scripts of the topic `shadcn-base-ui`.
 *
 * Statements:
 *   B1  An ignore marker of component-audit that silences no finding on its
 *       line or the next is an error (ignore-unused); a marker that
 *       silences one is not reported, and neither is the finding.
 *   B2  A marker without a reason is an error and silences nothing.
 *
 * Run from a scratch project that has fast-check installed:
 *   cp -r <skill>/tests . && SKILL_ROOT=<skill> bun test tests/shadcn-base-ui-scripts.test.ts
 */

import { afterAll, beforeAll, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import * as fc from "fast-check";

const SKILL = resolve(process.env["SKILL_ROOT"] ?? join(import.meta.dir, ".."));
const AUDIT = join(SKILL, "scripts/shadcn-base-ui/component-audit.ts");

let scratch = "";
beforeAll(() => {
  // Inside the project that runs the tests, never in a shared temp folder.
  scratch = mkdtempSync(join(process.cwd(), ".shadcn-scripts-"));
});
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

interface Finding {
  readonly rule: string;
  readonly line: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFinding(value: unknown): value is Finding {
  return isRecord(value) && typeof value["rule"] === "string" && typeof value["line"] === "number";
}

/** The findings of the JSON component-audit printed. */
function readFindings(out: string): Finding[] {
  const parsed: unknown = JSON.parse(out);
  const findings = isRecord(parsed) ? parsed["findings"] : undefined;
  if (!Array.isArray(findings) || !findings.every((item: unknown) => isFinding(item)))
    throw new Error(`component-audit printed no findings list: ${out}`);
  return findings;
}

let counter = 0;
function audit(name: string, text: string): { code: number; findings: Finding[] } {
  counter += 1;
  const root = join(scratch, `p${counter}`);
  mkdirSync(join(root, "src"), { recursive: true });
  writeFileSync(join(root, "src", name), text);
  const run = spawnSync(process.execPath, [AUDIT, "--root", root, "--json", "--migrate"], {
    cwd: root,
    encoding: "utf8",
  });
  return {
    code: run.status ?? -1,
    findings: readFindings(run.stdout),
  };
}

// One line per rule, a blank line between them: a marker reaches its own line and the next one only.
const LINES = [
  ['import { Slot } from "@radix-ui/react-slot";', "radix-import"],
  ["export const a = <Trigger asChild />;", "as-child"],
  ['export const b = <div data-state="open" />;', "state-attribute"],
  ['import { cva } from "class-variance-authority";', "utility-class-helper"],
] as const;

test("B1: a marker that silences nothing is an error, a marker that silences a finding is not", async () => {
  await fc.assert(
    fc.property(
      fc.constantFrom(0, 1, 2, 3),
      fc.constantFrom(0, 1, 2, 3),
      fc.boolean(),
      (target, rule, above) => {
        const marker = `// component-audit-ignore ${LINES[rule]?.[1]}: accepted in this test`;
        const text = LINES.map(([line], index) =>
          index !== target ? line : above ? `${marker}\n${line}` : `${line} ${marker}`,
        ).join("\n\n");
        const result = audit("probe.tsx", `${text}\n`);
        const markerLine =
          text.split("\n").findIndex((line) => line.includes("component-audit-ignore")) + 1;
        const codeLine = above ? markerLine + 1 : markerLine;
        const unused = result.findings
          .filter((finding) => finding.rule === "ignore-unused")
          .map((finding) => finding.line);
        if (target === rule) {
          expect(unused).toEqual([]);
          expect(
            result.findings
              .filter((finding) => finding.line === codeLine)
              .map((finding) => finding.rule),
          ).not.toContain(LINES[rule]?.[1]);
        } else {
          expect(unused).toEqual([markerLine]);
          expect(result.code).toBe(1);
        }
      },
    ),
    { numRuns: 40 },
  );
});

test("B1 in a stylesheet: a marker in a CSS comment follows the same law", () => {
  const used = audit(
    "a.module.css",
    "/* component-audit-ignore important: accepted in this test */\n.a { color: var(--x) !important; }\n",
  );
  expect(used.findings.map((finding) => finding.rule)).toEqual([]);
  const stale = audit(
    "b.module.css",
    "/* component-audit-ignore important: accepted in this test */\n.a { color: var(--x); }\n",
  );
  expect(stale.findings.map((finding) => `${finding.line}:${finding.rule}`)).toEqual([
    "1:ignore-unused",
  ]);
  expect(stale.code).toBe(1);
});

test("B2: a marker without a reason is an error and silences nothing", () => {
  const result = audit(
    "probe.tsx",
    "// component-audit-ignore as-child\nexport const a = <Trigger asChild />;\n",
  );
  expect(result.findings.map((finding) => `${finding.line}:${finding.rule}`).toSorted()).toEqual([
    "1:ignore-without-reason",
    "2:as-child",
  ]);
  expect(result.code).toBe(1);
});
