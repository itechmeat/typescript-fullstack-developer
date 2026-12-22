#!/usr/bin/env bun
/**
 * Lists the places where a change may have weakened a check, so that each
 * one gets a recorded decision before the change is merged.
 *
 *   bun weakening-scan.ts --base <git ref> [--root <dir>] [--json]
 *
 * It compares the working tree with the merge base of <base> and HEAD, so
 * committed and uncommitted changes are both seen.
 *
 * A candidate is a question, not a verdict. The scan cannot tell a
 * refactoring from a weakening; the answer is written by the author
 * (see references/formal-verification/change-control.md).
 *
 * Exit codes:
 *   0  no candidate
 *   1  candidates were found (each is listed)
 *   2  input error (not a git repository, unknown ref, a change that
 *      touches no tracked file, bad argument)
 *
 * Needs: git on PATH. No other dependency.
 */

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";

/** Compiler options that are checks. Turning one off removes a class of guarantees. */
const STRICT_FLAGS = [
  "strict",
  "noImplicitAny",
  "strictNullChecks",
  "strictFunctionTypes",
  "strictBindCallApply",
  "strictPropertyInitialization",
  "useUnknownInCatchVariables",
  "noUncheckedIndexedAccess",
  "exactOptionalPropertyTypes",
  "noImplicitOverride",
  "noImplicitReturns",
  "noFallthroughCasesInSwitch",
  "noPropertyAccessFromIndexSignature",
] as const;

const TEST_FILE = /(\.(test|spec)\.[cm]?[jt]sx?$)|((^|\/)(tests?|__tests__)\/)/;
const SOURCE_FILE = /\.[cm]?tsx?$/;
const TSCONFIG_FILE = /(^|\/)tsconfig[^/]*\.json$/;

const SKIP = /\b(test|it|describe)\.(skip|todo|skipIf|if|failing)\b|\bx(it|test|describe)\s*\(/;
const PRECONDITION = /\bfc\.pre\s*\(/;
const NUM_RUNS = /\bnumRuns\s*:\s*([0-9_]+)/;
const ASSERTION = /\bexpect\s*\(|\bfc\.assert\s*\(|\bassert[A-Za-z]*\s*\(/;
const TYPE_ESCAPE = /@ts-ignore|@ts-nocheck|\bas\s+any\b|\bas\s+unknown\s+as\b/;
const EXPECT_ERROR = /@ts-expect-error/;
const STATEMENT_LINE = /^\s*(\||[-*]\s|[0-9]+\.\s|#{1,6}\s)/;

interface Candidate {
  readonly kind: string;
  readonly file: string;
  readonly line?: number;
  readonly detail: string;
}

interface FileDiff {
  readonly added: Array<{ line: number; text: string }>;
  readonly removed: Array<{ line: number; text: string }>;
}

class InputError extends Error {}

const USAGE = `Usage: bun weakening-scan.ts --base <git ref> [options]

Lists changes between the merge base of <git ref> and the working tree
that may have weakened a check.

  --base <git ref>  the branch the change will be merged into, for example origin/main
  --root <dir>      a folder inside the repository (default: the current directory)
  --json            print the candidates as JSON
  --help            print this text

Exit codes: 0 no candidate, 1 candidates were found, 2 input error.`;

function git(root: string, args: readonly string[], allowFailure = false): string {
  const run = spawnSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  if (run.error !== undefined)
    throw new InputError(`git could not be started: ${run.error.message}`);
  if (run.status !== 0) {
    if (allowFailure) return "";
    throw new InputError(`git ${args.join(" ")} failed: ${run.stderr.trim()}`);
  }
  return run.stdout;
}

/** Added and removed lines per file, from a diff with no context lines. */
function parseDiff(diff: string): Map<string, FileDiff> {
  const files = new Map<string, FileDiff>();
  let current: FileDiff | null = null;
  let oldLine = 0;
  let newLine = 0;
  let oldPath = "";
  for (const line of diff.split("\n")) {
    if (line.startsWith("--- ")) {
      oldPath = line.slice(4).replace(/^a\//, "");
    } else if (line.startsWith("+++ ")) {
      const newPath = line.slice(4).replace(/^b\//, "");
      current = { added: [], removed: [] };
      files.set(newPath === "/dev/null" ? oldPath : newPath, current);
    } else if (line.startsWith("@@")) {
      const match = /^@@ -([0-9]+)(?:,[0-9]+)? \+([0-9]+)/.exec(line);
      if (match !== null) {
        oldLine = Number(match[1]);
        newLine = Number(match[2]);
      }
    } else if (current !== null && line.startsWith("+")) {
      current.added.push({ line: newLine++, text: line.slice(1) });
    } else if (current !== null && line.startsWith("-")) {
      current.removed.push({ line: oldLine++, text: line.slice(1) });
    }
  }
  return files;
}

/** Parses JSON that may hold comments and trailing commas, as tsconfig files do. */
function parseJsonWithComments(text: string): unknown {
  let out = "";
  let inString = false;
  for (let index = 0; index < text.length; index++) {
    const char = text.charAt(index);
    const next = text[index + 1];
    if (inString) {
      out += char;
      if (char === "\\") out += text[++index] ?? "";
      else if (char === '"') inString = false;
    } else if (char === '"') {
      inString = true;
      out += char;
    } else if (char === "/" && next === "/") {
      while (index < text.length && text[index] !== "\n") index++;
      out += "\n";
    } else if (char === "/" && next === "*") {
      index = text.indexOf("*/", index + 2);
      if (index === -1) break;
      index++;
    } else {
      out += char;
    }
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, "$1"));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function tryParse(text: string, parse: (text: string) => unknown): unknown {
  try {
    return parse(text);
  } catch {
    return undefined;
  }
}

function checksOf(value: unknown): Array<Record<string, unknown>> {
  return isRecord(value) && Array.isArray(value.checks) ? value.checks.filter(isRecord) : [];
}

function compareChecks(file: string, before: unknown, after: unknown): Candidate[] {
  const now = new Map(checksOf(after).map((check) => [check.id, check]));
  const found: Candidate[] = [];
  for (const old of checksOf(before)) {
    const current = now.get(old.id);
    const id = String(old.id);
    if (current === undefined) {
      found.push({ kind: "check removed", file, detail: `${id} (${String(old.kind)}) is gone` });
      continue;
    }
    if (
      typeof old.maxSteps === "number" &&
      typeof current.maxSteps === "number" &&
      current.maxSteps < old.maxSteps
    ) {
      found.push({
        kind: "bound lowered",
        file,
        detail: `${id}: maxSteps ${old.maxSteps} -> ${current.maxSteps}`,
      });
    }
    for (const field of ["kind", "guards", "file", "main", "name"]) {
      if (old[field] !== current[field]) {
        found.push({
          kind: "check redirected",
          file,
          detail: `${id}: ${field} ${String(old[field])} -> ${String(current[field])}`,
        });
      }
    }
  }
  return found;
}

function compilerOptionsOf(value: unknown): Record<string, unknown> {
  return isRecord(value) && isRecord(value.compilerOptions) ? value.compilerOptions : {};
}

function compareTsconfig(file: string, before: unknown, after: unknown): Candidate[] {
  const old = compilerOptionsOf(before);
  const now = compilerOptionsOf(after);
  const found: Candidate[] = [];
  for (const flag of STRICT_FLAGS) {
    if (old[flag] === true && now[flag] !== true) {
      found.push({
        kind: "compiler check turned off",
        file,
        detail: `${flag}: true -> ${String(now[flag])}`,
      });
    }
  }
  return found;
}

function scanLines(file: string, diff: FileDiff): Candidate[] {
  const found: Candidate[] = [];
  const isTest = TEST_FILE.test(file);

  if (isTest) {
    for (const { line, text } of diff.added) {
      if (SKIP.test(text)) found.push({ kind: "check skipped", file, line, detail: text.trim() });
      if (PRECONDITION.test(text))
        found.push({ kind: "precondition added", file, line, detail: text.trim() });
    }
    const runs = (lines: FileDiff["added"]) =>
      lines.flatMap(({ line, text }) => {
        const value = NUM_RUNS.exec(text)?.[1];
        return value === undefined ? [] : [{ line, runs: Number(value.replaceAll("_", "")) }];
      });
    const before = runs(diff.removed);
    const after = runs(diff.added);
    for (const [index, old] of before.entries()) {
      const now = after[index];
      if (now === undefined) break;
      if (now.runs < old.runs) {
        found.push({
          kind: "generator runs lowered",
          file,
          line: now.line,
          detail: `numRuns ${old.runs} -> ${now.runs}`,
        });
      }
    }
    if (before.length > after.length) {
      found.push({
        kind: "generator runs lowered",
        file,
        detail: "an explicit numRuns was removed, the default applies",
      });
    }
    const count = (lines: FileDiff["added"], pattern: RegExp) =>
      lines.filter(({ text }) => pattern.test(text)).length;
    const lostAssertions = count(diff.removed, ASSERTION) - count(diff.added, ASSERTION);
    if (lostAssertions > 0) {
      found.push({
        kind: "assertions removed",
        file,
        detail: `${lostAssertions} more removed than added`,
      });
    }
    const lostControls = count(diff.removed, EXPECT_ERROR) - count(diff.added, EXPECT_ERROR);
    if (lostControls > 0) {
      found.push({
        kind: "type-level control removed",
        file,
        detail: `${lostControls} @ts-expect-error fewer`,
      });
    }
  } else if (SOURCE_FILE.test(file)) {
    for (const { line, text } of diff.added) {
      if (TYPE_ESCAPE.test(text))
        found.push({ kind: "type check bypassed", file, line, detail: text.trim() });
    }
    const count = (lines: FileDiff["added"]) =>
      lines.filter(({ text }) => EXPECT_ERROR.test(text)).length;
    const lostControls = count(diff.removed) - count(diff.added);
    if (lostControls > 0) {
      found.push({
        kind: "type-level control removed",
        file,
        detail: `${lostControls} @ts-expect-error fewer`,
      });
    }
  }

  if (basename(file) === "invariants.md") {
    for (const { line, text } of diff.removed) {
      if (STATEMENT_LINE.test(text)) {
        found.push({ kind: "invariant removed or reworded", file, line, detail: text.trim() });
      }
    }
  }
  return found;
}

function scan(root: string, base: string): Candidate[] {
  git(root, ["rev-parse", "--show-toplevel"]);
  const mergeBase = git(root, ["merge-base", base, "HEAD"]).trim();
  const found: Candidate[] = [];

  // Whole files: what was deleted, and which kept traces were edited.
  const rows = git(root, ["diff", "--name-status", "--no-renames", mergeBase])
    .split("\n")
    .filter((row) => row.includes("\t"));
  if (rows.length === 0) throw new InputError(`the change against ${base} touches no tracked file`);
  for (const row of rows) {
    const [status, file] = row.split("\t");
    if (status === undefined || file === undefined) continue;
    if (status === "D") {
      if (file.endsWith(".itf.json"))
        found.push({ kind: "kept trace removed", file, detail: "deleted" });
      else if (file.endsWith(".qnt"))
        found.push({ kind: "model removed", file, detail: "deleted" });
      else if (basename(file) === "checks.json")
        found.push({ kind: "check list removed", file, detail: "deleted" });
      else if (basename(file) === "invariants.md")
        found.push({ kind: "invariants removed", file, detail: "deleted" });
      else if (TEST_FILE.test(file))
        found.push({ kind: "test file deleted", file, detail: "deleted" });
    } else if (status === "M" && file.endsWith(".itf.json")) {
      found.push({
        kind: "kept trace edited",
        file,
        detail: "regenerate it from the model instead of editing it",
      });
    }
    if (status === "M" && (basename(file) === "checks.json" || TSCONFIG_FILE.test(file))) {
      const beforeText = git(root, ["show", `${mergeBase}:${file}`], true);
      const afterPath = join(root, file);
      const afterText = existsSync(afterPath) ? readFileSync(afterPath, "utf8") : "";
      if (basename(file) === "checks.json") {
        found.push(
          ...compareChecks(file, tryParse(beforeText, JSON.parse), tryParse(afterText, JSON.parse)),
        );
      } else {
        found.push(
          ...compareTsconfig(
            file,
            tryParse(beforeText, parseJsonWithComments),
            tryParse(afterText, parseJsonWithComments),
          ),
        );
      }
    }
  }

  // Lines: only files that still exist are read line by line.
  const diff = git(root, ["diff", "--unified=0", "--no-renames", "--diff-filter=M", mergeBase]);
  for (const [file, fileDiff] of parseDiff(diff)) found.push(...scanLines(file, fileDiff));
  return found;
}

function main(): number {
  const argv = process.argv.slice(2);
  if (argv.includes("--help")) {
    console.log(USAGE);
    return 0;
  }
  let root = process.cwd();
  let base: string | null = null;
  let json = false;
  try {
    for (let index = 0; index < argv.length; index++) {
      const argument = argv[index];
      if (argument === "--json") json = true;
      else if (argument === "--base" || argument === "--root") {
        const value = argv[++index];
        if (value === undefined || value.startsWith("--"))
          throw new InputError(`${argument} needs a value`);
        if (argument === "--base") base = value;
        else root = resolve(value);
      } else throw new InputError(`unknown argument ${argument}`);
    }
    if (base === null)
      throw new InputError("--base <git ref> is required, for example --base origin/main");
    const found = scan(root, base);
    if (json) {
      console.log(JSON.stringify({ candidates: found }, null, 2));
    } else if (found.length === 0) {
      console.log("no weakening candidate");
    } else {
      for (const candidate of found) {
        const where =
          candidate.line === undefined ? candidate.file : `${candidate.file}:${candidate.line}`;
        console.log(`${candidate.kind}: ${where}: ${candidate.detail}`);
      }
      console.log(`\n${found.length} weakening candidates. Each needs a recorded decision.`);
    }
    return found.length === 0 ? 0 : 1;
  } catch (error) {
    if (!(error instanceof InputError)) throw error;
    console.error(`input error: ${error.message}`);
    return 2;
  }
}

process.exit(main());
