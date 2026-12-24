#!/usr/bin/env bun
/**
 * Scans Vitest test files for the mistakes that make a test pass when it
 * should fail, fail on another machine, or leak into the next test. It
 * reads text; every finding is a candidate with a file and a line. A value
 * that another file or a variable holds is not followed: a test object
 * imported under another name, options in a constant, a path alias other
 * than `@/`, `~/` and `#`.
 *
 *   bun test-smells.ts [paths...] [--root <dir>] [--json] [--strict]
 *
 * Rules (severity in brackets):
 *   focused [error]           .only committed: CI fails, a local run hides the rest of the file
 *   done-callback [error]     a test or a hook takes `done`: Vitest passes it the context, the test ends at once and passes
 *   nested-hoisted [error]    vi.mock, vi.unmock or vi.hoisted not at the top level: an error since Vitest 5
 *   unawaited-async [error]   resolves, rejects, expect.poll, expect.element or toMatchFileSnapshot as a statement
 *                             without await; one that is assigned, listed or returned counts as awaited
 *   real-sleep [warn]         a test waits on a real timer: slow, and flaky on a loaded machine. In a
 *                             file with fake timers only an awaited delay written as a number counts
 *   timers-not-restored [warn] vi.useFakeTimers in a file without vi.useRealTimers
 *   spy-on-namespace [warn]   vi.spyOn on `import * as` of a local module: calls inside that module stay real,
 *                             and browser mode refuses it
 *   string-mock-path [warn]   vi.mock("./x") with a string: a moved file leaves the mock pointing nowhere;
 *                             write vi.mock(import("./x"))
 *   env-assignment [warn]     process.env.X = ... in a test: use vi.stubEnv with unstubEnvs
 *   global-assignment [warn]  globalThis.x = ... in a test: use vi.stubGlobal with unstubGlobals
 *   retry-in-test [warn]      a retry option on a test: a flaky test that passes on the second try is reported green
 *   dom-snapshot [warn]       a snapshot of rendered markup: it asserts everything, so a diff is accepted unread
 *   large-snapshot-file [warn] a .snap file above 300 lines next to the test file
 *   unretried-dom-read [warn] in a *.browser.test.* file, expect(...) on a locator without expect.element
 *   query-by-structure [warn] in a *.browser.test.* file, querySelector or getByTestId: find elements by role and name
 *
 * What a test proves (no assertion, mock echo, duplicates) is checked by
 * scripts/methodology/test-inventory.ts; this script does not repeat it.
 * A test file that imports another runner (bun:test, node:test, Jest,
 * Playwright) and not vitest is not a Vitest test: it is left out, and the
 * number of such files is named on stderr. string-mock-path, env-assignment
 * and global-assignment are one finding per file with the number of places.
 * vitest-audit.ts imports the functions that read code from here.
 *
 * paths     files or folders to scan (default: the current folder), each read once. Test files
 *           are *.test.* and *.spec.*; node_modules, dist, build, coverage and
 *           dot-folders are left out. A link that leads nowhere is named on
 *           stderr and skipped.
 * --root    start in this folder: the default paths, the paths and files
 *           named here and what is read next to the project count from it.
 * --json    print one JSON object
 * --strict  exit 1 on warnings too
 *
 * Exit codes:
 *   0  no error-level finding (with --strict: no finding at all)
 *   1  at least one error-level finding (with --strict: any finding)
 *   2  input error (missing or unreadable path, no Vitest test file under the paths, bad argument)
 *
 * Needs: Bun only. It reads files and changes nothing.
 */

import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";

import { InputError } from "../architecture/source.ts";

const USAGE = `Usage: bun test-smells.ts [paths...] [--root <dir>] [--json] [--strict]

Lists Vitest test code that passes when it should fail, depends on the machine,
or leaks into the next test.

Examples:
  bun test-smells.ts
  bun test-smells.ts src --strict
  bun test-smells.ts src/components --json

Exit codes: 0 no error-level finding, 1 errors found (or any finding with --strict), 2 input error.`;

type Severity = "error" | "warn";

interface Finding {
  readonly rule: string;
  readonly severity: Severity;
  readonly file: string;
  readonly line: number;
  readonly text: string;
}

export { InputError };

const SKIPPED_FOLDERS = new Set(["node_modules", "dist", "build", "coverage", "out"]);

// --- reading code (vitest-audit.ts uses this part too) --------------------------

const spaces = (part: string): string => part.replace(/[^\n]/g, " ");

/** After one of these words a quote or a slash starts a literal, not a word such as "don't". */
const BEFORE_LITERAL =
  /(^|[^\w$.])(return|typeof|case|in|of|throw|await|from|import|export|default|else|yield|as)$/;

/**
 * Replaces comments, the inside of strings, template text and regular
 * expressions with spaces. Offsets and lines stay, and so do the quotes.
 * With `keepText` only the comments go.
 */
export function blank(source: string, keepText = false): string {
  const kept = keepText ? (part: string): string => part : spaces;
  // One entry per open template literal: the depth of braces inside its `${ }`.
  const templates: number[] = [];
  const chunks: string[] = [];
  let before = "";
  let index = 0;
  const emit = (chunk: string, end: number): void => {
    chunks.push(chunk);
    before = (before + chunk).slice(-40);
    index = end;
  };
  const templateText = (): void => {
    let end = index;
    while (end < source.length && source[end] !== "`" && !source.startsWith("${", end))
      end += source[end] === "\\" ? 2 : 1;
    const isEnd = source[end] !== "$";
    const stop = end + (isEnd ? 1 : 2);
    emit(kept(source.slice(index, end)) + source.slice(end, stop), stop);
    if (isEnd) templates.pop();
  };
  /** The end of a literal on this line, or -1: then the character is text of JSX or a division. */
  const literalEnd = (close: string): number => {
    let inClass = false;
    for (let end = index + 1; end < source.length; end += 1) {
      const char = source[end];
      if (char === "\\") end += 1;
      else if (char === "\n") return -1;
      else if (char === close && !inClass) return end;
      else if (close === "/" && (char === "[" || char === "]")) inClass = char === "[";
    }
    return -1;
  };
  while (index < source.length) {
    const char = source.charAt(index);
    const next = source[index + 1];
    if (char === "/" && (next === "*" || (next === "/" && !/\w:$/.test(before)))) {
      const close = source.indexOf(next === "/" ? "\n" : "*/", index + 2);
      const end = close < 0 ? source.length : next === "/" ? close : close + 2;
      emit(spaces(source.slice(index, end)), end);
    } else if (char === "/" || char === '"' || char === "'") {
      const starts =
        char === "/"
          ? /([=(,:;!&|?{[+*%~^-]|=>|^)\s*$/.test(before) || BEFORE_LITERAL.test(before.trimEnd())
          : !/[\w$]$/.test(before) || BEFORE_LITERAL.test(before);
      const end = starts ? literalEnd(char) : -1;
      if (end < 0) emit(char, index + 1);
      else emit(char + kept(source.slice(index + 1, end)) + char, end + 1);
    } else if (char === "`") {
      templates.push(0);
      emit(char, index + 1);
      templateText();
    } else if (char === "{" || char === "}") {
      const depth = templates.at(-1);
      emit(char, index + 1);
      if (depth === undefined) continue;
      if (char === "}" && depth === 0) templateText();
      else templates[templates.length - 1] = depth + (char === "{" ? 1 : -1);
    } else {
      const length = source.slice(index).search(/["'`/{}]/);
      const end = length < 0 ? source.length : index + length;
      emit(source.slice(index, end), end);
    }
  }
  return chunks.join("");
}

export interface Code {
  /** The source with comments and all text blanked. */
  readonly code: string;
  /** The source with only the comments blanked, at the same offsets. */
  readonly text: string;
  /** The offset of the closing bracket for each opening one. */
  readonly closes: ReadonlyMap<number, number>;
  /** How many brackets are open at each offset. */
  readonly depth: readonly number[];
  /** False when the brackets do not match: then depths are not to be trusted. */
  readonly balanced: boolean;
}

export function readCode(source: string): Code {
  const code = blank(source);
  const closes = new Map<number, number>();
  const depth: number[] = [];
  const open: number[] = [];
  let balanced = true;
  for (let index = 0; index < code.length; index += 1) {
    const char = code.charAt(index);
    if (")]}".includes(char)) {
      const start = open.pop();
      if (start === undefined || !["()", "[]", "{}"].includes(`${code.charAt(start)}${char}`))
        balanced = false;
      if (start !== undefined) closes.set(start, index);
    }
    depth.push(open.length);
    if ("([{".includes(char)) open.push(index);
  }
  return {
    code,
    text: blank(source, true),
    closes,
    depth,
    balanced: balanced && open.length === 0,
  };
}

export interface Span {
  readonly start: number;
  readonly end: number;
}

/** The parts between an opening bracket and its closing one, cut at the commas of that level. */
export function partsOf({ code, closes }: Code, open: number): Span[] {
  const close = closes.get(open) ?? code.length;
  const parts: Span[] = [];
  let start = open + 1;
  for (let index = start; index <= close; index += 1) {
    if (index === close || code[index] === ",") {
      const lead = /^\s*/.exec(code.slice(start, index))?.[0].length ?? 0;
      if (start + lead < index) parts.push({ start: start + lead, end: index });
      start = index + 1;
    } else index = closes.get(index) ?? index;
  }
  return parts;
}

export interface Entry extends Span {
  readonly key: string;
}

/** The keys of an object literal with the place of each value. A spread has the key "...". */
export function entriesOf(source: Code, open: number): Entry[] {
  return partsOf(source, open).map(({ start, end }) => {
    const part = source.text.slice(start, end);
    if (part.startsWith("...")) return { key: "...", start: start + 3, end };
    const match = /^(["'`]?)([^"'`\s:(,]+)\1\s*(:\s*)?/.exec(part);
    const key = match?.[2] ?? "";
    return { key, start: match?.[3] === undefined ? start : start + match[0].length, end };
  });
}

/** Files under a path that `accept` takes, each once. A link that leads nowhere is named on stderr. */
export function listFiles(path: string, accept: RegExp, seen = new Set<string>()): string[] {
  let real: string;
  let isFolder: boolean;
  try {
    real = realpathSync(path);
    isFolder = statSync(real).isDirectory();
  } catch {
    console.error(`not checked: ${path} is a link that leads nowhere`);
    return [];
  }
  if (seen.has(real)) return [];
  seen.add(real);
  if (!isFolder) return accept.test(path) ? [path] : [];
  let names: string[];
  try {
    names = readdirSync(path);
  } catch (error) {
    throw new InputError(`cannot read ${path}: ${messageOf(error)}`);
  }
  return names
    .toSorted()
    .filter((name) => !name.startsWith(".") && !SKIPPED_FOLDERS.has(name))
    .flatMap((name) => listFiles(join(path, name), accept, seen));
}

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function readText(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    throw new InputError(`cannot read ${path}: ${messageOf(error)}`);
  }
}

// --- the rules --------------------------------------------------------------------

const TEST_FILE = /\.(test|spec)\.[cm]?[jt]sx?$/;
const BROWSER_TEST_FILE = /\.browser\.(test|spec)\.[cm]?[jt]sx?$/;
const IMPORTED = /\b(?:from|import|require)\s*\(?\s*(["'])([^"'\n]+)\1/g;
const OTHER_RUNNER =
  /^(?:bun:test|node:test|@jest\/globals|@playwright\/(?:test|experimental-ct-\w+))$/;
/** Habits that a file repeats: one finding tells it. */
const ONCE_PER_FILE = new Set(["string-mock-path", "env-assignment", "global-assignment"]);
const LARGE_SNAPSHOT_LINES = 300;

const HOOKS = ["beforeEach", "afterEach", "beforeAll", "afterAll"];
/** Members of a test function whose call defines no test. */
const NO_DEFINITION = new Set(["extend", "each", "for", "skipIf", "runIf", "override", "scoped"]);
const LOCAL_PATH = /^(\.{0,2}\/|[@~]\/|#)/;
const MARKUP =
  /\b(container|innerHTML|outerHTML|baseElement)\b|\b(asFragment|renderToStaticMarkup|renderToString)\(/;
const ASSIGNS = String.raw`\s*(?:\?\?|\|\||&&)?=(?![=>])`;
const MEMBER = String.raw`(?:\.\w+|\[[^\]]*\])`;
const GLOBAL = "(?:globalThis|global|window)";
const ENV_WRITES = new RegExp(
  String.raw`\bprocess\.env\b${MEMBER}?${ASSIGNS}|\bdelete\s+process\.env\b|\bObject\.assign\(\s*process\.env\b`,
  "g",
);
const GLOBAL_WRITES = new RegExp(
  String.raw`(?<![\w$.])${GLOBAL}${MEMBER}${ASSIGNS}|\bObject\.(?:defineProperty|assign)\(\s*${GLOBAL}\s*,`,
  "g",
);

/** A delay of 10 ms or more, written as a number. */
const isLong = (delay: string): boolean => /^\d[\d_]+$/.test(delay);

interface Member {
  readonly name: string;
  readonly at: number;
}

interface Chain {
  /** The names after the head, in order: `test.concurrent.only(...)` has two. */
  readonly members: readonly Member[];
  /** The bracket of the last call, or -1, and the name right before it. */
  readonly call: number;
  readonly called: string;
  /** The bracket of the first call, or -1. */
  readonly first: number;
}

/** The end of `<...>` before a call, or the same place when there is none. */
function skipTypes(code: string, from: number): number {
  if (code[from] !== "<") return from;
  let open = 0;
  for (let index = from; index < code.length; index += 1) {
    if (code[index] === "<") open += 1;
    else if (code[index] === ">" && code[index - 1] !== "=") open -= 1;
    if (open === 0) return index + 1;
  }
  return from;
}

/** Reads what follows a name: members, type arguments and calls. */
function chainAt({ code, text, closes }: Code, from: number): Chain {
  const members: Member[] = [];
  let call = -1;
  let first = -1;
  let called = "";
  let last = "";
  let index = from;
  for (;;) {
    const at = index + (/^\s*/.exec(code.slice(index, index + 200))?.[0].length ?? 0);
    const open = skipTypes(code, at);
    const member = /^(?:\?\.|\.)\s*([\w$]+)|^\[(["'`])([\w$]+)\2\]/.exec(text.slice(at, at + 80));
    if (code[open] === "(") {
      call = open;
      if (first < 0) first = open;
      called = last;
      last = "";
      index = (closes.get(open) ?? code.length) + 1;
    } else if (member !== null) {
      last = member[1] ?? member[3] ?? "";
      members.push({ name: last, at });
      index = at + member[0].length;
    } else if (code[at] === "`" && last !== "") {
      index = code.indexOf("`", at + 1) + 1;
      if (index === 0) break;
    } else break;
  }
  return { members, call, called, first };
}

/** Names given to a value whose expression matches, such as `const html = renderToString(...)`. */
function namesFor(code: string, value: string): string[] {
  const shape = new RegExp(
    String.raw`\b(?:const|let|var)\s+([\w$]+)\s*(?::[^=;]+)?=\s*(?:await\s+)?${value}`,
    "g",
  );
  return [...code.matchAll(shape)].map((match) => match[1] ?? "");
}

/** Whether a file belongs to another test runner, by its imports. */
function isForeign(path: string): boolean {
  const names = [...blank(readText(path), true).matchAll(IMPORTED)].map((match) => match[2] ?? "");
  return (
    names.some((name) => OTHER_RUNNER.test(name)) &&
    !names.some((name) => /^(?:vitest|vite-plus\/test)(?:\/|$)/.test(name))
  );
}

/** Keeps the first finding of each habit, with the number of places. */
function onePerHabit(findings: readonly Finding[]): Finding[] {
  return findings.flatMap((finding) => {
    if (!ONCE_PER_FILE.has(finding.rule)) return [finding];
    const all = findings.filter(({ rule }) => rule === finding.rule);
    if (all[0] !== finding) return [];
    const more = all.length > 1 ? ` (${all.length} places in this file)` : "";
    return [{ ...finding, text: `${finding.text}${more}` }];
  });
}

function scanFile(path: string, root: string): Finding[] {
  const file = relative(root, path) || basename(path);
  const raw = readText(path);
  const rawLines = raw.split("\n");
  const source = readCode(raw);
  const { code, text, closes, depth, balanced } = source;
  const isBrowser = BROWSER_TEST_FILE.test(path);
  const found = new Map<string, Finding>();
  const add = (rule: string, severity: Severity, at: number): void => {
    const line = code.slice(0, at).split("\n").length;
    const shown = (rawLines[line - 1] ?? "").trim().slice(0, 160);
    found.set(`${rule}:${line}`, { rule, severity, file, line, text: shown });
  };
  const each = (shape: RegExp, use: (match: RegExpExecArray) => void): void => {
    for (const match of code.matchAll(shape)) use(match);
  };
  const literalAt = (at: number): string =>
    /^\s*(["'`])([^"'`]*)\1/.exec(text.slice(at, at + 400))?.[2] ?? "";
  /** The code right before an offset. */
  const ahead = (at: number): string => code.slice(Math.max(0, at - 1000), at);
  const part = ({ start, end }: Span): string => code.slice(start, end).trim();

  // Tests, suites and hooks ------------------------------------------------------
  const apis = new Set(["test", "it", "describe", "suite", "bench"]);
  each(/\bimport\s*\{([^}]*)\}\s*from\b/g, (match) => {
    if (literalAt(match.index + match[0].length) !== "vitest") return;
    for (const [, name = "", alias = ""] of (match[1] ?? "").matchAll(/(\w+)\s+as\s+([\w$]+)/g))
      if (apis.has(name)) apis.add(alias);
  });
  for (let size = 0; size !== apis.size;) {
    size = apis.size;
    for (const name of namesFor(code, String.raw`(?:${[...apis].join("|")})\s*\.\s*extend\b`))
      apis.add(name);
  }
  const heads = [...apis, ...HOOKS].map((name) => name.replaceAll("$", String.raw`\$`)).join("|");
  each(new RegExp(String.raw`(?<![\w$.])(${heads})(?![\w$])(?!\s*:)`, "g"), (match) => {
    const { members, call, called } = chainAt(source, match.index + match[0].length);
    for (const { name, at } of members) if (name === "only") add("focused", "error", at);
    if (call < 0 || NO_DEFINITION.has(called)) return;
    const [, ...args] = partsOf(source, call);
    const isHook = HOOKS.includes(called) || HOOKS.includes(match[1] ?? "");
    const isTable = members.some(({ name }) => name === "each" || name === "for");
    for (const arg of isHook ? partsOf(source, call) : args) {
      if (code[arg.start] === "{") {
        for (const entry of entriesOf(source, arg.start)) {
          if (entry.key === "only" && part(entry) === "true") add("focused", "error", entry.start);
          if (entry.key === "retry" && part(entry) !== "0")
            add("retry-in-test", "warn", entry.start);
        }
      } else if (
        !isTable &&
        /^(async\s+)?(function\b[^(]*\(\s*done\b|\(\s*done\s*[,:)?]|done\s*=>)/.test(part(arg))
      )
        add("done-callback", "error", arg.start);
    }
  });
  each(/^[ \t]*(fit|fdescribe)\(\s*["'`]/gm, ({ 0: whole, 1: name = "", index }) => {
    const own = new RegExp(
      String.raw`\b(function|const|let|var)\s+${name}\b|\bimport\b[^;"']*\b${name}\b[^;"']*\bfrom\b`,
    );
    if (!own.test(code)) add("focused", "error", index + whole.indexOf(name));
  });

  const namespaces = new Set<string>();
  each(/\bimport\s+(?:[\w$]+\s*,\s*)?\*\s*as\s+([\w$]+)\s+from\b/g, (match) => {
    if (LOCAL_PATH.test(literalAt(match.index + match[0].length))) namespaces.add(match[1] ?? "");
  });
  const markup = new Set(namesFor(code, String.raw`(?:renderToStaticMarkup|renderToString)\(`));
  const locators = new Set(
    namesFor(code, String.raw`(?:screen|page)\s*\.\s*getBy\w+\([^;]*?\)\s*(?:;|\n)`),
  );

  // Mocks --------------------------------------------------------------------------
  each(/(?<![\w$.])(?:vi|vitest)\s*\.\s*(\w+)/g, (match) => {
    const name = match[1] ?? "";
    const open = skipTypes(code, match.index + match[0].length);
    if (code[open] !== "(") return;
    const lineStart = code.lastIndexOf("\n", match.index) + 1;
    const isNested = balanced
      ? (depth[match.index] ?? 0) > 0 || /=>\s*$/.test(ahead(match.index))
      : /^\s/.test(code.slice(lineStart));
    if (/^(mock|unmock|hoisted)$/.test(name) && isNested)
      add("nested-hoisted", "error", match.index);
    if (/^(mock|doMock)$/.test(name) && LOCAL_PATH.test(literalAt(open + 1)))
      add("string-mock-path", "warn", match.index);
    const [target] = partsOf(source, open);
    if (target === undefined) return;
    if (name === "spyOn" && namespaces.has(part(target)))
      add("spy-on-namespace", "warn", match.index);
    if (name === "setConfig" && code[target.start] === "{") {
      for (const entry of entriesOf(source, target.start))
        if (entry.key === "retry" && part(entry) !== "0") add("retry-in-test", "warn", entry.start);
    }
  });

  // Assertions -----------------------------------------------------------------------
  each(/(?<![\w$.])expect(?![\w$])/g, (match) => {
    const { members, first } = chainAt(source, match.index + match[0].length);
    if (first < 0) return;
    const names = members.map(({ name }) => name);
    const head = (members[0]?.at ?? first) < first ? names[0] : "";
    const isAsync =
      head === "poll" ||
      head === "element" ||
      names.some((name) => /^(resolves|rejects|toMatchFileSnapshot)$/.test(name));
    // The promise is dropped only where a statement starts; after `=`, `(`, `[`, `,` or `=>` it is handed on.
    const start = ahead(match.index).replace(/\bvoid\s*$/, "");
    const before = start.trimEnd();
    const isStatement =
      /(^|[;{})]|\belse)$/.test(before) ||
      (/[\w$"'`\]]$/.test(before) &&
        /\n\s*$/.test(start) &&
        !/\b(return|await|yield)$/.test(before));
    if (isAsync && isStatement) add("unawaited-async", "error", match.index);

    const subject = code.slice(first + 1, closes.get(first) ?? code.length).trim();
    if (
      names.some((name) => /^toMatch(Inline)?Snapshot$/.test(name)) &&
      (MARKUP.test(subject) || markup.has(subject))
    )
      add("dom-snapshot", "warn", match.index);
    if (
      isBrowser &&
      head === "" &&
      !names.includes("toMatchScreenshot") &&
      (/^(screen|page)\.getBy\w+\(/.test(subject) ||
        locators.has(subject.replace(/\s*\.\s*elements?\(\)$/, "")))
    )
      add("unretried-dom-read", "warn", match.index);
  });

  // Time -------------------------------------------------------------------------------
  const isFake = /\b(vi|vitest)\.useFakeTimers\(/.exec(code);
  if (isFake !== null && !/\b(vi|vitest)\.useRealTimers\(/.test(code))
    add("timers-not-restored", "warn", isFake.index);
  each(/\bnew\s+Promise\b/g, (match) => {
    const open = skipTypes(code, match.index + match[0].length);
    const body = code.slice(open + 1, closes.get(open) ?? open + 1);
    const resolver = /^\s*(?:async\s+)?(?:function\b[^(]*)?\(?\s*([\w$]+)/.exec(body)?.[1];
    if (code[open] !== "(" || resolver === undefined) return;
    const timer = new RegExp(
      String.raw`\bsetTimeout\(\s*(?:\(\)\s*=>\s*)?${resolver.replaceAll("$", String.raw`\$`)}\b(?:\([^()]*\))?\s*,\s*([^),]+)`,
    ).exec(body);
    const delay = timer?.[1]?.trim() ?? "0";
    const isAwaited = /\bawait\s*$/.test(ahead(match.index));
    // Under fake timers a promise that is not awaited here, or a named delay, is code that waits in fake time.
    const waits =
      isFake === null
        ? isLong(delay) || (isAwaited && /^[a-z_$]/i.test(delay))
        : isAwaited && isLong(delay);
    if (waits) add("real-sleep", "warn", match.index);
  });
  const sleeps = ["sleep", "delay", "wait"];
  each(/\bimport\s*\{([^}]*)\}\s*from\b/g, (match) => {
    if (!/^(node:)?timers\/promises$/.test(literalAt(match.index + match[0].length))) return;
    const name = /\bsetTimeout\b(?:\s+as\s+([\w$]+))?/.exec(match[1] ?? "");
    if (name !== null) sleeps.push(name[1] ?? "setTimeout");
  });
  each(new RegExp(String.raw`\bawait\s+(?:${sleeps.join("|")})\(\s*(\w+)`, "g"), (match) => {
    if (isLong(match[1] ?? "") || /^[A-Z][A-Z\d_]+$/.test(match[1] ?? ""))
      add("real-sleep", "warn", match.index);
  });

  // State of the process ------------------------------------------------------------------
  each(ENV_WRITES, ({ index }) => add("env-assignment", "warn", index));
  each(GLOBAL_WRITES, ({ index }) => add("global-assignment", "warn", index));
  each(/\(\s*(process\.env|globalThis|global|window)\s+as\b/g, ({ 1: target, index }) => {
    const rest = code.slice((closes.get(index) ?? index) + 1);
    if (new RegExp(`^${MEMBER}${ASSIGNS}`).test(rest))
      add(target === "process.env" ? "env-assignment" : "global-assignment", "warn", index);
  });

  if (isBrowser) {
    each(/\.\s*querySelector(?:All)?(?=\s*[<(])|\bgetByTestId(?=\s*\()/g, ({ index }) =>
      add("query-by-structure", "warn", index),
    );
  }

  const snapshot = join(dirname(path), "__snapshots__", `${basename(path)}.snap`);
  const count = existsSync(snapshot) ? readText(snapshot).trimEnd().split("\n").length : 0;
  if (count > LARGE_SNAPSHOT_LINES) {
    found.set("large-snapshot-file", {
      rule: "large-snapshot-file",
      severity: "warn",
      file: relative(root, snapshot),
      line: 1,
      text: `${count} lines of snapshot for one test file`,
    });
  }
  return onePerHabit([...found.values()].toSorted((a, b) => a.line - b.line));
}

/**
 * Goes into the folder of --root before a path is read, so every path and
 * default means what it means when the script is started there.
 */
function enterRoot(argv: readonly string[]): void {
  const at = argv.indexOf("--root");
  if (at === -1) return;
  const root = argv[at + 1];
  if (root === undefined || root.startsWith("--")) throw new InputError("--root needs a folder");
  if (argv.includes("--root", at + 1)) throw new InputError("--root is given twice");
  if (statSync(root, { throwIfNoEntry: false })?.isDirectory() !== true)
    throw new InputError(`--root ${root} is not a folder: files go into [paths...]`);
  process.chdir(root);
}

function parseArgs(argv: readonly string[]) {
  const options = { paths: [] as string[], json: false, strict: false, help: false };
  enterRoot(argv);
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] ?? "";
    if (arg === "--root") index += 1;
    else if (arg === "--json") options.json = true;
    else if (arg === "--strict") options.strict = true;
    else if (arg === "--help" || arg === "-h") options.help = true;
    else if (arg.startsWith("--")) throw new InputError(`unknown argument: ${arg}`);
    else options.paths.push(arg);
  }
  if (options.paths.length === 0) options.paths.push(".");
  return options;
}

function main(): number {
  const options = parseArgs(Bun.argv.slice(2));
  if (options.help) {
    console.log(USAGE);
    return 0;
  }
  const root = process.cwd();
  const seen = new Set<string>();
  const all = options.paths.flatMap((path) => {
    if (!existsSync(path)) throw new InputError(`no such file or folder: ${path}`);
    return listFiles(resolve(path), TEST_FILE, seen);
  });
  const files = all.filter((path) => !isForeign(path));
  const others = all.length - files.length;
  if (others > 0) console.error(`not checked: ${others} test file(s) of another runner`);
  if (files.length === 0)
    throw new InputError(
      `no ${others > 0 ? "Vitest " : ""}test file (*.test.*, *.spec.*) under ${options.paths.join(", ")}`,
    );
  const findings = files.toSorted().flatMap((file) => scanFile(file, root));
  const errors = findings.filter((finding) => finding.severity === "error").length;
  const warnings = findings.length - errors;

  if (options.json) {
    console.log(JSON.stringify({ files: files.length, errors, warnings, findings }, null, 2));
  } else {
    for (const finding of findings) {
      console.log(
        `${finding.severity.padEnd(5)} ${finding.rule}  ${finding.file}:${finding.line}  ${finding.text}`,
      );
    }
    console.log(`${files.length} test file(s): ${errors} error(s), ${warnings} warning(s)`);
  }
  if (errors > 0) return 1;
  return options.strict && warnings > 0 ? 1 : 0;
}

/** Runs a script: an input error goes to stderr with exit code 2. */
export function runMain(run: () => number): void {
  try {
    process.exitCode = run();
  } catch (error) {
    if (!(error instanceof InputError)) throw error;
    console.error(`input error: ${error.message}`);
    console.error("Run with --help for usage.");
    process.exitCode = 2;
  }
}

if (import.meta.main) runMain(main);
