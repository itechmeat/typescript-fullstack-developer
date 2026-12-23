#!/usr/bin/env bun
/**
 * Takes stock of the tests of a project: how many there are, how they
 * compare with the code, and which of them prove little.
 *
 *   bun test-inventory.ts [paths...] [--src <folder>] [--top 10] [--json] [--strict]
 *
 * It reads test files (`*.test.*`, `*.spec.*`, and files in `__tests__`)
 * and reports:
 *   - the number of test files, tests and assertions, and lines of test
 *     code against lines of source code when --src is given;
 *   - the files with the most tests;
 *   - tests that prove little, each with file and line:
 *       no-assertion   the body holds no assertion at all
 *       weak-only      every assertion only says "something came back"
 *                      (toBeDefined, toBeTruthy, not.toThrow and the like)
 *       snapshot-only  the only assertion is a snapshot
 *       duplicate      two tests of one group have the same title. A title that
 *                      is computed (`${name} works`) is not compared
 *       disabled       a test that is switched off, by itself or by its group, or
 *                      marked as pending; also skipIf and todoIf, which may run
 *       mock-echo      the test calls a mock and asserts the value it told the
 *                      mock to return
 *
 * A test is a call of `test` or `it`, alone or through the modifiers of
 * Vitest 5.1.2 and Bun 1.5 (only, skip, todo, concurrent, sequential,
 * serial, fails, failing). A table or a condition takes a second call that
 * holds the title and the body: `test.each(rows)(...)`, `test.for(rows)(...)`,
 * `test.runIf(cond)(...)`, `test.skipIf(cond)(...)` and the other `...If`
 * forms. A name the file gives to one of them (`test as check`,
 * `const dbTest = test.extend(...)`) is read too. Other members (extend,
 * scoped, override, describe, suite, the hooks) are not tests and are not
 * counted.
 *
 * The parser of Bun removes types and comments first; the rest is read as
 * text, and the flags are candidates. A flagged test may be fine: an
 * assertion can live in a helper from another file (one named `assert...` or
 * `expect...` is taken for an assertion, and so is a function of the same
 * file that holds one). In a file that imports Testing Library, `getBy...`
 * and `findBy...` throw when nothing is found, so what they return is no weak
 * subject. Read the line before deleting or
 * rewriting anything. Not seen: a call of `skip()` inside a body, a test
 * function under another name from another file, and a mock set up outside
 * the test.
 *
 * paths      files or folders to search for tests. Default: the current
 *            folder. node_modules, dist, build, coverage, out and folders
 *            that start with a dot are left out.
 * --src      a folder of source code, for the ratio of test lines to
 *            source lines. Test files inside it are not counted as source.
 * --top      how many of the largest test files to list. Default 10.
 * --strict   exit 1 when at least one test is flagged.
 * --json     print one JSON object instead of text.
 *
 * A path without a test file, a test file without a test and a broken link
 * are named on stderr.
 *
 * Exit codes:
 *   0  the inventory was printed (with --strict: and nothing was flagged)
 *   1  --strict and at least one test was flagged
 *   2  input error (missing path, no test file or no test under the paths, a
 *      file that cannot be read, bad argument), or a test file does not
 *      parse: it is named, and the inventory of the others is printed
 *
 * Needs only Bun. It reads files and changes nothing.
 */

import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { extname, join, relative, resolve } from "node:path";

const USAGE = `Usage: bun test-inventory.ts [paths...] [--src <folder>] [--top 10] [--json] [--strict]

Counts tests and lists the ones that prove little.

Examples:
  bun test-inventory.ts
  bun test-inventory.ts tests src --src src
  bun test-inventory.ts packages/api --strict --json

Exit codes: 0 printed, 1 flagged tests under --strict, 2 input error
or a test file that does not parse.`;

class InputError extends Error {}

const LEFT_OUT_FOLDERS = new Set(["node_modules", "dist", "build", "coverage", "out"]);
const CODE_FILE = /\.[cm]?[jt]sx?$/;
const TEST_FILE = /(\.(test|spec)\.[cm]?[jt]sx?$)|((^|\/)__tests__\/)/;
const DECLARATION_FILE = /\.d\.[cm]?ts$/;

type Flag = "no-assertion" | "weak-only" | "snapshot-only" | "duplicate" | "disabled" | "mock-echo";

interface Flagged {
  readonly flag: Flag;
  readonly file: string;
  readonly line: number;
  readonly title: string;
}

interface FileReport {
  readonly file: string;
  readonly tests: number;
  readonly assertions: number;
  readonly lines: number;
}

/** The code files under a path. Each real folder is read once, so a link to a parent ends. */
function walk(path: string, into: string[], seen = new Set<string>()): void {
  // A link to nothing: there is no file to read.
  if (!existsSync(path)) {
    console.error(`warning: broken link ${relative(process.cwd(), path)}`);
    return;
  }
  if (statSync(path).isFile()) {
    if (CODE_FILE.test(path)) into.push(path);
    return;
  }
  const real = realpathSync(path);
  if (seen.has(real)) return;
  seen.add(real);
  for (const name of readdirSync(path).toSorted()) {
    if (name.startsWith(".") || LEFT_OUT_FOLDERS.has(name)) continue;
    walk(join(path, name), into, seen);
  }
}

/** Lines that hold code: not empty and not only a comment. */
function codeLines(text: string): number {
  return text.split("\n").filter((line) => {
    const trimmed = line.trim();
    return (
      trimmed !== "" &&
      !trimmed.startsWith("//") &&
      !trimmed.startsWith("*") &&
      !trimmed.startsWith("/*")
    );
  }).length;
}

/** The text with every character but a line break turned into a space. */
function spaces(text: string): string {
  return text.replace(/[^\n]/g, " ");
}

/** Marks the end of a template literal, so that it can be told from the start of a nested one. */
const TEMPLATE_END = "\u0001";

/**
 * Blanks comments, patterns and the inside of strings and templates, keeping
 * every offset, the quotes and the code in `${...}`.
 */
function blank(source: string): string {
  let out = "";
  let index = 0;
  const templates: number[] = [];
  const templateText = (): void => {
    let end = index;
    while (end < source.length) {
      const char = source[end];
      if (char === "\\") end += 2;
      else if (char === "`") {
        out += spaces(source.slice(index, end)) + TEMPLATE_END;
        index = end + 1;
        templates.pop();
        return;
      } else if (char === "$" && source[end + 1] === "{") {
        out += `${spaces(source.slice(index, end))}\${`;
        index = end + 2;
        templates[templates.length - 1] = 0;
        return;
      } else end += 1;
    }
    out += spaces(source.slice(index));
    index = source.length;
  };
  while (index < source.length) {
    const char = source.charAt(index);
    const next = source[index + 1];
    // The open brace depth of the innermost template substitution, if inside one.
    const depth = templates.at(-1);
    if (char === "/" && (next === "/" || next === "*")) {
      const close = next === "/" ? source.indexOf("\n", index) : source.indexOf("*/", index + 2);
      const end = close < 0 ? source.length : next === "/" ? close : close + 2;
      out += spaces(source.slice(index, end));
      index = end;
    } else if (char === '"' || char === "'") {
      let end = index + 1;
      while (end < source.length && source[end] !== char && source[end] !== "\n")
        end += source[end] === "\\" ? 2 : 1;
      out += char + spaces(source.slice(index + 1, end)) + (end < source.length ? char : "");
      index = end + 1;
    } else if (char === "`") {
      templates.push(0);
      out += char;
      index += 1;
      templateText();
    } else if (char === "{" && depth !== undefined) {
      templates[templates.length - 1] = depth + 1;
      out += char;
      index += 1;
    } else if (char === "}" && depth !== undefined) {
      if (depth === 0) {
        out += char;
        index += 1;
        templateText();
      } else {
        templates[templates.length - 1] = depth - 1;
        out += char;
        index += 1;
      }
    } else if (
      char === "/" &&
      /([=(,:;&|?{}[\n*%<>~^]|(?<!\+)\+|(?<!-)-|(?<![\w$)\]])!)$|(?<![\w$.])(return|typeof|case|in|of|throw|await)$/.test(
        out.trimEnd() || "\n",
      )
    ) {
      let end = index + 1;
      let inClass = false;
      while (end < source.length && source[end] !== "\n") {
        const at = source[end];
        if (at === "\\") end += 2;
        else {
          if (at === "[") inClass = true;
          else if (at === "]") inClass = false;
          else if (at === "/" && !inClass) break;
          end += 1;
        }
      }
      out += spaces(source.slice(index, end + 1));
      index = end + 1;
    } else {
      out += char;
      index += 1;
    }
  }
  return out;
}

/** The offset just after the bracket or template end that closes the one at `open`. */
function closing(code: string, open: number): number {
  let depth = 0;
  for (let index = open; index < code.length; index += 1) {
    const char = code.charAt(index);
    if ("([{`".includes(char)) depth += 1;
    else if (")]}".includes(char) || char === TEMPLATE_END) {
      depth -= 1;
      if (depth === 0) return index + 1;
    }
  }
  return code.length;
}

interface Range {
  readonly start: number;
  readonly end: number;
}

/** The arguments of the call whose parenthesis opens at `open`. */
function argumentsOf(code: string, open: number): Range[] {
  const last = closing(code, open) - 1;
  const ranges: Range[] = [];
  let start = open + 1;
  for (let index = start; index <= last; index += 1) {
    const char = code.charAt(index);
    if (index === last || char === ",") {
      if (code.slice(start, index).trim() !== "") {
        const lead = /^\s*/.exec(code.slice(start, index))?.[0].length ?? 0;
        ranges.push({ start: start + lead, end: index });
      }
      start = index + 1;
    } else if ("([{`".includes(char)) index = closing(code, index) - 1;
  }
  return ranges;
}

/** Every name of a test or a group carries the line of the source, which the parser would lose. */
const LINE_MARK = /__line(\d+)\b/g;
const MARKED_CALL = /(?<![\w.$])([\w$]+)__line(\d+)((?:\.[A-Za-z]+)*)\s*(?=[(`])/g;
/** Members of test and it that keep the call a test (Vitest 5.1.2, Bun 1.5). */
const TEST_MODIFIERS = new Set([
  "only",
  "skip",
  "todo",
  "concurrent",
  "sequential",
  "serial",
  "fails",
  "failing",
]);
/** Members whose call takes a table or a condition; the title and the body are in the second call. */
const TWO_CALL_MODIFIERS = new Set([
  "each",
  "for",
  "runIf",
  "skipIf",
  "if",
  "todoIf",
  "failingIf",
  "concurrentIf",
  "serialIf",
]);
const TABLE_MODIFIERS = new Set(["each", "for"]);
/** An assertion with a matcher; what follows the call decides whether it checks anything. */
const EXPECT = /(?<![\w$])expect(?:TypeOf|Typeof|\.(?:soft|poll|element))?\s*(?=\()/g;
const MATCHER = /^\s*((?:\.\w+)*?)\.(to[A-Z]\w*)\s*(?=\()/;
/** The value goes to a variable or a helper, which may hold the matcher. */
const HANDED_ON = /(?:[=(,:?[]|\breturn)\s*$/;
const OTHER_ASSERTION =
  /\bassert(?!ions\b)[A-Za-z]*(?:\.\w+)*\s*\(|\bexpect(?!TypeOf\b|Typeof\b)[A-Z]\w*\s*\(|\bexpect\.(?:unreachable|fail)\s*\(|\.should\b|\bt\.(?:is|deepEqual|true|false|throws)\s*\(/g;
/** The runner fails such a test when no assertion ran. */
const DECLARES_ASSERTIONS = /\bexpect\.(?:assertions|hasAssertions)\s*\(/;
const ASSERT_IMPORT = /\bimport\s+([^;"]+?)\s+from\s+"(?:node:)?assert(?:\/strict)?"/g;
const WEAK = new Set(["toBeDefined", "toBeTruthy", "toBeFalsy", "toHaveBeenCalled"]);
const WEAK_AFTER_NOT = new Set([
  "toBeNull",
  "toBeUndefined",
  "toBeFalsy",
  "toThrow",
  "toThrowError",
]);
const SNAPSHOT = /^to(?:Match|Throw)\w*Snapshot$/;
const EQUALITY = new Set(["toBe", "toEqual", "toStrictEqual"]);
const DISABLING = new Set(["skip", "todo", "skipIf", "todoIf"]);
const DISABLING_OPTION = /^\{[^{}]*\b(?:skip|todo):\s*true\b/;
/** Queries of Testing Library that throw when they find nothing. The locators of Vitest do not. */
const THROWING_QUERY = /(?<![\w$])(?:get|find)(?:All)?By[A-Z]\w*\(/;
const TESTING_LIBRARY = /\bfrom\s*"@testing-library\//;
const MOCK_VALUE =
  /(?:\.mock(?:Resolved|Return)Value(?:Once)?|\.mockImplementation(?:Once)?|\b(?:vi|jest)\.fn|(?<![\w.$])mock)\s*(?=\()/g;

const LOADERS: Readonly<Record<string, "ts" | "tsx">> = {
  ".ts": "ts",
  ".mts": "ts",
  ".cts": "ts",
  ".tsx": "tsx",
};

/** The JavaScript of a source, with every call of a test or a group marked; nothing when it does not parse. */
function parsed(source: string, file: string): string | undefined {
  const names = ["test", "it", "describe", "suite"];
  for (const [, name] of source.matchAll(/\b(?:test|it|describe)\s+as\s+(\w+)/g))
    if (name !== undefined) names.push(name);
  for (const [, name, from] of source.matchAll(
    /\b(?:const|let)\s+(\w+)\s*=\s*(?:[^;\n]*\?\s*)?(\w+)\b(?!\s*\()/g,
  ))
    if (name !== undefined && from !== undefined && names.includes(from)) names.push(name);
  let line = 1;
  let counted = 0;
  const marked = source.replace(
    new RegExp(`(?<![\\w.$/<])(?:${names.join("|")})(?=\\s*[.(<\`])`, "g"),
    (name, offset: number) => {
      line += source.slice(counted, offset).split("\n").length - 1;
      counted = offset;
      return `${name}__line${line}`;
    },
  );
  const transpiler = new Bun.Transpiler({
    loader: LOADERS[extname(file)] ?? "jsx",
    tsconfig: { compilerOptions: { experimentalDecorators: true } },
  });
  try {
    return transpiler.transformSync(marked);
  } catch {
    return undefined;
  }
}

interface Call {
  readonly line: number;
  readonly members: readonly string[];
  readonly start: number;
  readonly open: number;
  readonly end: number;
  readonly args: readonly Range[];
}

/** The calls of tests and groups. The call of a table or a condition is the second one. */
function markedCalls(code: string): Call[] {
  const calls: Call[] = [];
  for (const match of code.matchAll(MARKED_CALL)) {
    const members = (match[3] ?? "").split(".").filter((member) => member !== "");
    // `test.extend(...)`, `test.describe(...)`, `it.beforeEach(...)`: not a test.
    if (!members.every((member) => TEST_MODIFIERS.has(member) || TWO_CALL_MODIFIERS.has(member)))
      continue;
    let open = match.index + match[0].length;
    let end = closing(code, open);
    if (members.some((member) => TWO_CALL_MODIFIERS.has(member))) {
      const second = /^\s*\(/.exec(code.slice(end));
      if (second === null) continue;
      open = end + second[0].length - 1;
      end = closing(code, open);
    }
    // A method or a function that is named like a test.
    if (/^\s*\{/.test(code.slice(end))) continue;
    const args = argumentsOf(code, open);
    calls.push({ line: Number(match[2]), members, start: match.index, open, end, args });
  }
  return calls;
}

const isText = (code: string, range: Range | undefined): range is Range =>
  range !== undefined && /["'`]/.test(code.charAt(range.start));

/** Switched off for certain: by a member or by an option. */
function isOff(code: string, call: Call): boolean {
  const options = call.args[1];
  return (
    call.members.includes("skip") ||
    call.members.includes("todo") ||
    (options !== undefined && DISABLING_OPTION.test(code.slice(options.start, options.end)))
  );
}

interface Matcher {
  readonly subject: string;
  readonly negated: boolean;
  readonly name: string;
  readonly argument: string;
}

const compact = (text: string): string => text.replace(/\s+/g, "");

/** The assertions of a body: those with a matcher, and the number of the others. */
function assertionsOf(
  code: string,
  js: string,
  imported: RegExp | undefined,
): { matchers: Matcher[]; others: number } {
  const matchers: Matcher[] = [];
  let others = code.match(OTHER_ASSERTION)?.length ?? 0;
  if (imported !== undefined) others += code.match(imported)?.length ?? 0;
  for (const match of code.matchAll(EXPECT)) {
    const open = match.index + match[0].length;
    const end = closing(code, open);
    const matcher = MATCHER.exec(code.slice(end));
    if (matcher !== null) {
      const at = end + matcher[0].length;
      matchers.push({
        subject: compact(js.slice(open + 1, end - 1)),
        negated: /\.not\b/.test(matcher[1] ?? ""),
        name: matcher[2] ?? "",
        argument: compact(js.slice(at + 1, closing(code, at) - 1)),
      });
    } else if (/^\s*\./.test(code.slice(end)) || HANDED_ON.test(code.slice(0, match.index)))
      others += 1;
  }
  return { matchers, others };
}

function isWeak({ name, negated, argument }: Matcher): boolean {
  if (name === "toBeInstanceOf") return !negated && argument === "Object";
  return argument === "" && (negated ? WEAK_AFTER_NOT : WEAK).has(name);
}

/** The test calls a mock itself and expects the value the mock was given. */
function echoesMock(code: string, js: string, { subject, name, negated, argument }: Matcher) {
  if (negated || !EQUALITY.has(name)) return false;
  for (const match of code.matchAll(MOCK_VALUE)) {
    const open = match.index + match[0].length;
    const given = compact(js.slice(open + 1, closing(code, open) - 1));
    const value = /Value/.test(match[0])
      ? given
      : /^(?:async)?\(\)=>(?!\{)(.+)$/.exec(given)?.[1]?.replace(/^\((\{.*\})\)$/, "$1");
    if (value !== argument) continue;
    // The statement up to the mock names it: `const load = vi.fn()`, `load`, `vi.mocked(load)`.
    const before = /[^;\n]*$/.exec(code.slice(0, match.index))?.[0] ?? "";
    const mock = /^\s*(?:(?:const|let)\s+(\w+)\s*=|\w+\.mocked\(([\w.$]+)|([\w.$]+))/.exec(before);
    const called = mock?.[1] ?? mock?.[2] ?? mock?.[3];
    if (called !== undefined && subject.replace(/^await/, "").startsWith(`${called}(`)) return true;
  }
  return false;
}

/** Calls of the functions of a file that hold an assertion, directly or through each other. */
function assertingHelpers(code: string, js: string, imported?: RegExp): RegExp | undefined {
  const helpers = new Map<string, string>();
  for (const match of code.matchAll(
    /\bfunction\s*\*?\s*([\w$]+)\s*(?=\()|\b(?:const|let)\s+([\w$]+)\s*=\s*(?=(?:async\b\s*)?(?:function\b|\(|[\w$]+\s*=>))/g,
  )) {
    const start = match.index + match[0].length;
    let end = match[1] === undefined ? start : closing(code, start);
    while (end < code.length && code[end] !== ";") {
      const isBody = code[end] === "{" && match[1] !== undefined;
      end = "([{`".includes(code.charAt(end)) ? closing(code, end) : end + 1;
      if (isBody) break;
    }
    const text = code.slice(start, end);
    if (match[1] === undefined && !/=>|^(?:async\s+)?function\b/.test(text)) continue;
    helpers.set(match[1] ?? match[2] ?? "", `${text}\n${js.slice(start, end)}`);
  }
  const asserting = new Set<string>();
  let calls: RegExp | undefined;
  for (let size = -1; size < asserting.size;) {
    size = asserting.size;
    for (const [name, both] of helpers) {
      const body = both.slice(0, (both.length - 1) / 2);
      const { matchers, others } = assertionsOf(body, both.slice(body.length + 1), imported);
      if (matchers.length + others > 0 || calls?.test(body) === true) asserting.add(name);
    }
    if (asserting.size > 0) {
      const names = [...asserting].map((name) => name.replaceAll("$", "\\$")).join("|");
      // Called, or handed over: `test("a", checksOrder)`.
      calls = new RegExp(`(?<![\\w.$])(?:${names})(?=\\s*[(,)])`);
    }
  }
  return calls;
}

/** The names a file gives to what it imports from node:assert. */
function importedAssertions(js: string): RegExp | undefined {
  const names = [...js.matchAll(ASSERT_IMPORT)].flatMap(([, clause = ""]) =>
    clause.split(/[{},]/).flatMap((part) => /([\w$]+)\s*$/.exec(part)?.[1] ?? []),
  );
  const own = names.filter((name) => !name.startsWith("assert"));
  return own.length === 0
    ? undefined
    : new RegExp(`(?<![\\w.$])(?:${own.join("|")})(?:\\.\\w+)*\\s*\\(`, "g");
}

function titleOf(js: string, code: string, range: Range | undefined): string {
  if (!isText(code, range)) return "(computed title)";
  const raw = js.slice(range.start, range.end).trim().replace(LINE_MARK, "");
  return raw.slice(1, -1).replace(/\\(["'`\\])/g, "$1");
}

function inspect(
  file: string,
  shown: string,
): { report: FileReport; flagged: Flagged[] } | undefined {
  const source = readFileSync(file, "utf8");
  const js = parsed(source, file);
  if (js === undefined) return undefined;
  const code = blank(js);
  const imported = importedAssertions(js);
  const helpers = assertingHelpers(code, js, imported);
  const throwing = TESTING_LIBRARY.test(js);
  const flagged: Flagged[] = [];
  const titles = new Map<string, number>();
  let tests = 0;
  let assertions = 0;

  const isGroup = (call: Call): boolean => /^(?:describe|suite)__/.test(code.slice(call.start));
  const calls = markedCalls(code);
  const groups = calls.filter(isGroup);
  const off = groups.filter((call) => isOff(code, call));
  for (const call of calls) {
    const { line, members, start, open, end, args } = call;
    const [first] = args;
    // One argument that is no title: a call of a variable with the name of a test.
    if (isGroup(call) || first === undefined || (args.length === 1 && !isText(code, first)))
      continue;
    const title = titleOf(js, code, first);
    const flag = (name: Flag, shownTitle = title): void => {
      flagged.push({ flag: name, file: shown, line, title: shownTitle });
    };
    tests += 1;

    if (
      args.length === 1 ||
      isOff(code, call) ||
      members.some((member) => DISABLING.has(member)) ||
      off.some((group) => group.open < start && end <= group.end)
    ) {
      flag("disabled");
      continue;
    }
    const isComputed = code.slice(first.start, first.end).includes("${");
    if (
      isText(code, first) &&
      !isComputed &&
      !members.some((member) => TABLE_MODIFIERS.has(member))
    ) {
      const path = groups.filter((group) => group.open < start && end <= group.end);
      const key = [...path.map((group) => titleOf(js, code, group.args[0])), title].join("\n");
      const seen = titles.get(key);
      if (seen !== undefined) flag("duplicate", `${title} (also line ${seen})`);
      else titles.set(key, line);
    }

    const body = code.slice(open, end);
    const bodyJs = js.slice(open, end);
    const { matchers, others } = assertionsOf(body, bodyJs, imported);
    assertions += matchers.length + others;
    if (matchers.length + others === 0) {
      if (!DECLARES_ASSERTIONS.test(body) && helpers?.test(body) !== true) flag("no-assertion");
      continue;
    }
    if (others > 0) continue;
    if (matchers.every(({ name }) => SNAPSHOT.test(name))) flag("snapshot-only");
    else if (
      matchers.every((matcher) => isWeak(matcher)) &&
      !(throwing && matchers.some(({ subject }) => THROWING_QUERY.test(subject)))
    )
      flag("weak-only");
    const [only] = matchers;
    if (matchers.length === 1 && only !== undefined && echoesMock(body, bodyJs, only))
      flag("mock-echo");
  }
  return { report: { file: shown, tests, assertions, lines: codeLines(source) }, flagged };
}

function main(): number {
  const argv = process.argv.slice(2);
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(USAGE);
    return 0;
  }
  const paths: string[] = [];
  let src: string | undefined;
  let top = 10;
  let json = false;
  let strict = false;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === undefined) break;
    if (arg === "--json") json = true;
    else if (arg === "--strict") strict = true;
    else if (arg === "--src") {
      src = argv[index + 1];
      if (src === undefined) throw new InputError("--src needs a folder");
      index += 1;
    } else if (arg === "--top") {
      const value = argv[index + 1];
      if (value === undefined || !/^\d+$/.test(value))
        throw new InputError("--top needs a whole number");
      top = Number(value);
      index += 1;
    } else if (arg.startsWith("--")) throw new InputError(`unknown argument ${arg}`);
    else paths.push(arg);
  }
  if (paths.length === 0) paths.push(".");

  const found = new Map<string, string>();
  for (const path of paths) {
    if (!existsSync(path)) throw new InputError(`${path} does not exist`);
    const files: string[] = [];
    walk(resolve(path), files);
    const tests = files.filter((file) => TEST_FILE.test(file));
    if (tests.length === 0) console.error(`warning: no test file under ${path}`);
    for (const file of tests) found.set(realpathSync(file), file);
  }
  if (found.size === 0)
    throw new InputError(`no test file (*.test.*, *.spec.*, __tests__/) under ${paths.join(", ")}`);

  const reports: FileReport[] = [];
  const flagged: Flagged[] = [];
  const unread: string[] = [];
  for (const file of found.values()) {
    const shown = relative(process.cwd(), file) || file;
    const result = inspect(file, shown);
    if (result === undefined) {
      unread.push(shown);
      console.error(`not read: ${shown} does not parse`);
      continue;
    }
    if (result.report.tests === 0) console.error(`warning: no test found in ${shown}`);
    reports.push(result.report);
    flagged.push(...result.flagged);
  }
  if (reports.every((report) => report.tests === 0))
    throw new InputError(`no test found in ${found.size} test file(s)`);

  let sourceLines: number | undefined;
  let sourceFiles: number | undefined;
  if (src !== undefined) {
    if (!existsSync(src)) throw new InputError(`${src} does not exist`);
    const all: string[] = [];
    walk(resolve(src), all);
    const sources = all.filter((file) => !TEST_FILE.test(file) && !DECLARATION_FILE.test(file));
    sourceFiles = sources.length;
    sourceLines = sources.reduce((sum, file) => sum + codeLines(readFileSync(file, "utf8")), 0);
  }

  const testLines = reports.reduce((sum, report) => sum + report.lines, 0);
  const totals = {
    testFiles: reports.length,
    tests: reports.reduce((sum, report) => sum + report.tests, 0),
    assertions: reports.reduce((sum, report) => sum + report.assertions, 0),
    testLines,
    sourceFiles,
    sourceLines,
    testToSourceLines:
      sourceLines === undefined || sourceLines === 0
        ? undefined
        : Math.round((testLines / sourceLines) * 100) / 100,
  };
  const largest = reports.toSorted((a, b) => b.tests - a.tests).slice(0, top);
  const byFlag: Record<string, number> = {};
  for (const item of flagged) byFlag[item.flag] = (byFlag[item.flag] ?? 0) + 1;

  if (json) {
    console.log(JSON.stringify({ totals, flags: byFlag, largest, flagged, unread }, null, 2));
  } else {
    console.log(
      `${totals.testFiles} test file(s), ${totals.tests} test(s), ${totals.assertions} assertion(s), ${totals.testLines} line(s) of test code`,
    );
    if (sourceLines !== undefined) {
      console.log(
        `${sourceFiles} source file(s), ${sourceLines} line(s) of source code, ${totals.testToSourceLines ?? "n/a"} line(s) of test per line of source`,
      );
    }
    if (largest.length > 0) {
      console.log("\nLargest test files:");
      for (const report of largest) {
        console.log(
          `  ${String(report.tests).padStart(4)} test(s)  ${String(report.lines).padStart(5)} line(s)  ${report.file}`,
        );
      }
    }
    if (flagged.length > 0) {
      console.log("\nTests that may prove little:");
      for (const item of flagged)
        console.log(`  ${item.flag.padEnd(13)} ${item.file}:${item.line}  ${item.title}`);
      const summary = Object.entries(byFlag).map(([flag, count]) => `${flag} ${count}`);
      console.log(`\n${flagged.length} flagged: ${summary.join(", ")}`);
    } else console.log("\nNo test was flagged.");
  }
  if (unread.length > 0) return 2;
  return strict && flagged.length > 0 ? 1 : 0;
}

try {
  process.exit(main());
} catch (error) {
  if (error instanceof InputError) {
    console.error(`input error: ${error.message}\n\n${USAGE}`);
    process.exit(2);
  }
  // The file system refused: no permission, or a file that went away.
  if (error instanceof Error && "syscall" in error) {
    console.error(`input error: ${error.message}`);
    process.exit(2);
  }
  throw error;
}
