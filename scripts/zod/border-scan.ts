#!/usr/bin/env bun
/**
 * Finds places where data crosses a border without a Zod schema, and the
 * Zod traps that let wrong data through a schema.
 *
 *   bun border-scan.ts [paths...] [--env-module <file>]... [--skip <rule>]... [--json]
 *
 * Rules:
 *   json-cast            `.json() as T`, `.json<T>()`, `JSON.parse(...) as T`:
 *                        outside data gets a type with no check
 *   env-read             `process.env`, `Bun.env`, `import.meta.env` read
 *                        outside the env module: settings are not checked
 *                        once at startup. The five constants of Vite,
 *                        import.meta.env.BASE_URL, DEV, PROD, MODE and SSR,
 *                        are not settings: the build writes them, always
 *                        and with a known type
 *   coerce-boolean       `z.coerce.boolean()`: "false" and "0" become true
 *   custom-without-check `z.custom<T>()` with no function accepts anything
 *   report-input         `reportInput: true` outside tests: inputs, secrets
 *                        included, land in issues, logs and responses
 *   schema-in-function   a schema built inside a function body: it is
 *                        rebuilt on every call (tens of times slower than
 *                        reusing one). A function body is the body of an
 *                        arrow function (a block or an expression), a
 *                        function declaration or expression, or a method,
 *                        with or without a return type. The blocks of if,
 *                        else, for, while, do, switch, try, catch and
 *                        finally are not. A getter of a recursive schema
 *                        and the function given to z.lazy (Zod 4 calls it
 *                        once) are not reported
 *
 * paths         files or folders. Default: the current folder. Folders
 *               named node_modules, dist, build, coverage, out and folders
 *               that start with a dot are skipped, and so are declaration
 *               files.
 * --env-module  a file allowed to read the environment. Repeatable. By
 *               default every file named env.ts, env.*.ts (any JS or TS
 *               extension) is allowed.
 * --skip        a rule not to run. Repeatable.
 * --json        print one JSON object instead of text.
 *
 * Test files (*.test.*, *.spec.*, files under a tests folder) are checked
 * only for json-cast and coerce-boolean. A tests folder counts only inside
 * the project: in the path from the current folder, or from the scanned
 * path when the file lies outside the current folder; a folder above the
 * project that happens to be called tests does not make every file a test.
 *
 * Setting a variable (`process.env.TZ = "UTC"`) is a write, not a read, and
 * is not reported as env-read; a read on the same line still is.
 *
 * The scan blanks comments, the text of strings and template literals and
 * regular expression literals first, so such text never changes a
 * finding; the code inside `${ }` stays code. The pattern rules read the
 * result line by line; schema-in-function follows the brackets of the
 * whole file. It does not run the compiler, so it can miss a form split
 * over lines and it can report a function that builds a schema once on
 * purpose (a factory called at module level). Read each line; skip a rule
 * for the project with --skip when its findings are all intended.
 *
 * Exit codes:
 *   0  no finding
 *   1  at least one finding (each is listed)
 *   2  input error (missing path, no JavaScript or TypeScript file under
 *      the paths, unknown rule, bad argument)
 *
 * Needs only Bun. It reads files and changes nothing.
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, isAbsolute, join, relative, resolve, sep } from "node:path";

const USAGE = `Usage: bun border-scan.ts [paths...] [--env-module <file>]... [--skip <rule>]... [--json]

Lists data that crosses a border without a schema and Zod traps.

Rules: json-cast, env-read, coerce-boolean, custom-without-check, report-input, schema-in-function

Examples:
  bun border-scan.ts src
  bun border-scan.ts src --env-module src/config/settings.ts
  bun border-scan.ts src --skip schema-in-function --json

Exit codes: 0 no finding, 1 findings, 2 input error.`;

const RULES = [
  "json-cast",
  "env-read",
  "coerce-boolean",
  "custom-without-check",
  "report-input",
  "schema-in-function",
] as const;
type RuleId = (typeof RULES)[number];

function isRuleId(value: string | undefined): value is RuleId {
  return RULES.some((rule) => rule === value);
}

/** The rules that read the code line by line, in the order they are checked. */
const PATTERN_RULES = [
  "json-cast",
  "env-read",
  "coerce-boolean",
  "custom-without-check",
  "report-input",
] as const satisfies readonly RuleId[];

const MESSAGES: Record<RuleId, string> = {
  "json-cast": "outside data gets a type without a check: parse it with a schema",
  "env-read": "environment read outside the env module: read it once through the env schema",
  "coerce-boolean": 'z.coerce.boolean() turns "false" and "0" into true: use z.stringbool()',
  "custom-without-check": "z.custom<T>() without a function accepts any value",
  "report-input": "reportInput: true copies inputs, secrets included, into issues",
  "schema-in-function":
    "schema built inside a function is rebuilt on every call: define it once at module level",
};

interface Finding {
  readonly file: string;
  readonly line: number;
  readonly rule: RuleId;
  readonly message: string;
  readonly text: string;
}

class InputError extends Error {}

const SKIPPED_FOLDERS = new Set(["node_modules", "dist", "build", "coverage", "out"]);
const SOURCE_FILE = /\.[cm]?[jt]sx?$/;
const DECLARATION_FILE = /\.d\.[cm]?ts$/;
const ENV_FILE = /^env(\.[\w-]+)?\.[cm]?[jt]sx?$/;
const TEST_FILE = /\.(test|spec|journey)\.[cm]?[jt]sx?$/;

const PATTERNS: Record<(typeof PATTERN_RULES)[number], RegExp> = {
  "json-cast":
    /\.json\(\s*\)\s*\)?\s*as\s+(?!const\b|unknown\b)|\.json<\s*[A-Za-z_[{]|JSON\.parse\([^;]*\)\s*\)?\s*as\s+(?!const\b|unknown\b)/,
  "env-read":
    /\b(process\.env|Bun\.env|import\.meta\.env(?!\.(?:BASE_URL|DEV|PROD|MODE|SSR)(?![\w$])))\b/,
  "coerce-boolean": /\bz\.coerce\.boolean\(/,
  "custom-without-check": /\bz\.custom(<[^>]*>)?\(\s*\)/,
  "report-input": /\breportInput\s*:\s*true\b/,
};
const SCHEMA_CALL =
  /\bz\.(object|strictObject|looseObject|array|tuple|union|discriminatedUnion|xor|intersection|record|enum|codec|pipe)\(/;

function collect(path: string, into: string[]): void {
  const stat = statSync(path);
  if (stat.isFile()) {
    if (SOURCE_FILE.test(path) && !DECLARATION_FILE.test(path)) into.push(path);
    return;
  }
  for (const name of readdirSync(path).toSorted()) {
    if (name.startsWith(".") || SKIPPED_FOLDERS.has(name)) continue;
    collect(join(path, name), into);
  }
}

/** A character after which a slash starts a regular expression, not a division. */
const REGEX_MAY_FOLLOW = /[=(,:;!&|?{}[\n+\-*%<>~^]/;
const KEYWORD_BEFORE_REGEX =
  /\b(return|typeof|case|do|else|in|of|void|delete|throw|new|await|yield)$/;

/** Replaces every character but a line break with a space. */
function blank(piece: string): string {
  return piece.replace(/[^\n]/g, " ");
}

/**
 * Blanks comments, the text of strings and template literals, and regular
 * expression literals; keeps the quotes, the code inside `${ }` and every
 * line break, so offsets and line numbers do not move.
 */
export function blankNoise(text: string): string {
  let out = "";
  let index = 0;
  /** One entry per open template literal: the depth of braces inside its current `${`. */
  const templates: number[] = [];
  /** Blanks template text from `index` up to the closing backtick or the next `${`. */
  const templateText = (): void => {
    let end = index;
    while (end < text.length) {
      const char = text[end];
      if (char === "\\") end += 2;
      else if (char === "`") {
        out += `${blank(text.slice(index, end))}\``;
        index = end + 1;
        templates.pop();
        return;
      } else if (char === "$" && text[end + 1] === "{") {
        out += `${blank(text.slice(index, end))}\${`;
        index = end + 2;
        templates[templates.length - 1] = 0;
        return;
      } else end += 1;
    }
    out += blank(text.slice(index));
    index = text.length;
  };
  while (index < text.length) {
    const char = text.charAt(index);
    const next = text[index + 1];
    if (char === "/" && next === "/") {
      const end = text.indexOf("\n", index);
      const stop = end === -1 ? text.length : end;
      out += blank(text.slice(index, stop));
      index = stop;
    } else if (char === "/" && next === "*") {
      const end = text.indexOf("*/", index + 2);
      const stop = end === -1 ? text.length : end + 2;
      out += blank(text.slice(index, stop));
      index = stop;
    } else if (char === '"' || char === "'") {
      let end = index + 1;
      while (end < text.length && text[end] !== char && text[end] !== "\n")
        end += text[end] === "\\" ? 2 : 1;
      const stop = Math.min(end, text.length);
      out += `${char}${blank(text.slice(index + 1, stop))}${text[stop] === char ? char : ""}`;
      index = text[stop] === char ? stop + 1 : stop;
    } else if (char === "`") {
      templates.push(0);
      out += char;
      index += 1;
      templateText();
    } else if (char === "{" && templates.length > 0) {
      templates[templates.length - 1] = (templates.at(-1) ?? 0) + 1;
      out += char;
      index += 1;
    } else if (char === "}" && templates.length > 0 && templates.at(-1) === 0) {
      out += char;
      index += 1;
      templateText();
    } else if (char === "}" && templates.length > 0) {
      templates[templates.length - 1] = (templates.at(-1) ?? 0) - 1;
      out += char;
      index += 1;
    } else if (char === "/") {
      let back = out.length - 1;
      while (back >= 0 && (out[back] === " " || out[back] === "\t")) back -= 1;
      const last = out[back] ?? "\n";
      const regex =
        REGEX_MAY_FOLLOW.test(last) ||
        KEYWORD_BEFORE_REGEX.test(out.slice(Math.max(0, back - 8), back + 1));
      if (!regex) {
        out += char;
        index += 1;
        continue;
      }
      let end = index + 1;
      let inClass = false;
      while (end < text.length && text[end] !== "\n") {
        const at = text[end];
        if (at === "\\") end += 2;
        else {
          if (at === "[") inClass = true;
          else if (at === "]") inClass = false;
          else if (at === "/" && !inClass) break;
          end += 1;
        }
      }
      const stop = Math.min(end, text.length);
      out += `/${blank(text.slice(index + 1, stop))}${text[stop] === "/" ? "/" : ""}`;
      index = text[stop] === "/" ? stop + 1 : stop;
    } else {
      out += char;
      index += 1;
    }
  }
  return out;
}

/** Keywords whose parenthesised head opens a block that is not a function body. */
const BLOCK_HEAD = /\b(if|for|while|switch|catch|with)\s*(await\s*)?$/;
const LAZY_CALL = /\bz\.lazy\s*$/;
/** How far back a head is looked for: no parameter list or return type is longer. */
const REACH = 4000;

/** The offset of the last character before `from` (inclusive) that is not white space, or -1. */
function lastNonSpace(code: string, from: number): number {
  let index = from;
  while (index >= 0 && /\s/.test(code.charAt(index))) index -= 1;
  return index;
}

/** The offset of the `(` that matches the `)` at `close`, or -1. */
function openingParen(code: string, close: number): number {
  let depth = 0;
  for (let index = close; index >= 0 && close - index < REACH; index -= 1) {
    const char = code[index];
    if (char === ")") depth += 1;
    else if (char === "(") {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}

/**
 * The `)` that ends the parameter list before a return type, scanning back
 * from `end` over `: Type`. -1 when the text before `end` is no return type.
 */
function closeBeforeReturnType(code: string, end: number): number {
  let depth = 0;
  for (let index = end; index >= 0 && end - index < REACH; index -= 1) {
    const char = code.charAt(index);
    if (char === ">" && code[index - 1] === "=") {
      index -= 1; // the arrow of a function type
      continue;
    }
    if (char === ")" || char === "]" || char === "}" || char === ">") depth += 1;
    else if (char === "(" || char === "[" || char === "{" || char === "<") {
      if (depth === 0) return -1;
      depth -= 1;
    } else if (depth === 0 && (char === ";" || char === "=")) return -1;
    else if (depth === 0 && char === ":") {
      const before = lastNonSpace(code, index - 1);
      return code[before] === ")" ? before : -1;
    }
  }
  return -1;
}

/**
 * Whether the `{` at `open` starts a function body, whether that function is
 * a getter, and where its parameter list starts (-1 when it has none here).
 */
function classifyBrace(code: string, open: number): { fn: boolean; getter: boolean; head: number } {
  const none = { fn: false, getter: false, head: -1 };
  const last = lastNonSpace(code, open - 1);
  if (last < 0) return none;
  if (code[last] === ">" && code[last - 1] === "=") return { fn: true, getter: false, head: -1 };
  // `(): {` opens an object return type, `x: {` a type or a value: neither is a body.
  if (code[last] === ":") return none;
  // `else {`, `try {`, `do {`, `finally {`, `class X {`: a word that is no return type.
  if (/\b(else|try|finally|do)$/.test(code.slice(Math.max(0, last - 8), last + 1))) return none;
  const close = code[last] === ")" ? last : closeBeforeReturnType(code, last);
  if (close < 0) return none;
  const paren = openingParen(code, close);
  if (paren < 0) return none;
  const head = code.slice(Math.max(0, paren - 200), paren).trimEnd();
  if (BLOCK_HEAD.test(head)) return none;
  return { fn: true, getter: /\bget\s+[\w$]+$/.test(head), head: paren };
}

interface Frame {
  readonly kind: "(" | "[" | "{" | "=>";
  /** The offset where the frame starts. */
  readonly start: number;
  /** A function body: a block after a function head, or the expression after `=>`. */
  readonly fn: boolean;
  /** A getter, or a function given to z.lazy: Zod calls it once. */
  readonly once: boolean;
  /** For `(`: the parentheses of a z.lazy call. */
  readonly lazy: boolean;
}

/** Line numbers (1-based) where a schema is built inside a function body, getters and z.lazy excluded. */
function schemasInFunctions(code: string): number[] {
  const calls = new Map<number, number>();
  for (const match of code.matchAll(new RegExp(SCHEMA_CALL.source, "g"))) calls.set(match.index, 0);
  const stack: Frame[] = [];
  const found = new Set<number>();
  let line = 1;
  // An `=>` frame ends where its expression ends: at `,` or `;` of its level, or at a closing bracket.
  const endExpressions = (): void => {
    while (stack.at(-1)?.kind === "=>") stack.pop();
  };
  const insideLazyCall = (): boolean => {
    const top = stack.at(-1);
    return top?.kind === "(" && top.lazy;
  };
  for (let index = 0; index < code.length; index += 1) {
    const char = code.charAt(index);
    if (char === "\n") line += 1;
    if (calls.has(index) && stack.some((frame) => frame.fn) && !stack.some((frame) => frame.once))
      found.add(line);
    if (char === "(" || char === "[") {
      stack.push({
        kind: char,
        start: index,
        fn: false,
        once: false,
        lazy: char === "(" && LAZY_CALL.test(code.slice(Math.max(0, index - 40), index)),
      });
    } else if (char === "{") {
      const { fn, getter, head } = classifyBrace(code, index);
      // An `=>` of a function type in the parameters or the return type (`(): Promise<() => void> {`) ends at the body.
      if (head >= 0) {
        while (stack.at(-1)?.kind === "=>" && (stack.at(-1)?.start ?? -1) > head) stack.pop();
      }
      stack.push({
        kind: "{",
        start: index,
        fn,
        once: getter || (fn && insideLazyCall()),
        lazy: false,
      });
    } else if (char === ")" || char === "]" || char === "}") {
      endExpressions();
      stack.pop();
    } else if (char === "," || char === ";") {
      endExpressions();
    } else if (char === "=" && code[index + 1] === ">") {
      index += 1;
      const rest = /^\s*/.exec(code.slice(index + 1))?.[0] ?? "";
      for (const ch of rest) if (ch === "\n") line += 1;
      index += rest.length;
      // A block body is classified at its `{`; an expression body is a frame of its own.
      if (code[index + 1] !== "{")
        stack.push({ kind: "=>", start: index, fn: true, once: insideLazyCall(), lazy: false });
    }
  }
  return [...found].toSorted((a, b) => a - b);
}

/** `process.env.X = ...` and `Bun.env["X"] = ...`: the target of an assignment, not a read. */
const ENV_WRITE = /\b(?:process\.env|Bun\.env)(?:\.[\w$]+|\[[^\]]*\])\s*=(?![=>])/g;

function scanFile(
  file: string,
  shown: string,
  inProject: string,
  active: ReadonlySet<RuleId>,
  envModules: ReadonlySet<string>,
): Finding[] {
  const original = readFileSync(file, "utf8");
  const originalLines = original.split("\n");
  const code = blankNoise(original);
  const lines = code.split("\n");
  const isTest =
    TEST_FILE.test(file) || inProject.split(sep).some((part) => part === "tests" || part === "e2e");
  const isEnvModule =
    envModules.has(file) || (envModules.size === 0 && ENV_FILE.test(basename(file)));
  const findings: Finding[] = [];
  const add = (rule: RuleId, line: number): void => {
    findings.push({
      file: shown,
      line,
      rule,
      message: MESSAGES[rule],
      text: (originalLines[line - 1] ?? "").trim(),
    });
  };
  lines.forEach((line, index) => {
    for (const rule of PATTERN_RULES) {
      if (!active.has(rule)) continue;
      if (isTest && rule !== "json-cast" && rule !== "coerce-boolean") continue;
      if (rule === "env-read" && isEnvModule) continue;
      const subject = rule === "env-read" ? line.replace(ENV_WRITE, " ") : line;
      if (PATTERNS[rule].test(subject)) add(rule, index + 1);
    }
  });
  if (active.has("schema-in-function") && !isTest) {
    for (const line of schemasInFunctions(code)) add("schema-in-function", line);
  }
  return findings.toSorted((a, b) => a.line - b.line);
}

function main(argv: readonly string[]): number {
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(USAGE);
    return 0;
  }
  const paths: string[] = [];
  const envModules = new Set<string>();
  const skipped = new Set<RuleId>();
  let json = false;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === undefined) break;
    if (arg === "--json") json = true;
    else if (arg === "--env-module") {
      const value = argv[++index];
      if (value === undefined || !existsSync(value))
        throw new InputError("--env-module needs an existing file");
      envModules.add(resolve(value));
    } else if (arg === "--skip") {
      const value = argv[++index];
      if (!isRuleId(value)) throw new InputError(`--skip needs one of: ${RULES.join(", ")}`);
      skipped.add(value);
    } else if (arg.startsWith("-")) throw new InputError(`unknown option ${arg}`);
    else paths.push(arg);
  }
  if (paths.length === 0) paths.push(".");
  const active = new Set(RULES.filter((rule) => !skipped.has(rule)));
  const files: string[] = [];
  const rootOf = new Map<string, string>();
  for (const path of paths) {
    if (!existsSync(path)) throw new InputError(`${path} does not exist`);
    const before = files.length;
    collect(resolve(path), files);
    for (const file of files.slice(before)) rootOf.set(file, resolve(path));
  }
  if (files.length === 0)
    throw new InputError(`no JavaScript or TypeScript file under ${paths.join(", ")}`);
  const findings = files.flatMap((file) => {
    const shown = relative(process.cwd(), file) || file;
    const inProject =
      shown.startsWith("..") || isAbsolute(shown)
        ? relative(rootOf.get(file) ?? file, file)
        : shown;
    return scanFile(file, shown, inProject, active, envModules);
  });

  if (json)
    console.log(JSON.stringify({ files: files.length, rules: [...active], findings }, null, 2));
  else {
    for (const finding of findings) {
      console.log(`${finding.file}:${finding.line} ${finding.rule}: ${finding.message}`);
      console.log(`    ${finding.text}`);
    }
    console.log(`${files.length} file(s) scanned, ${findings.length} finding(s)`);
  }
  return findings.length > 0 ? 1 : 0;
}

try {
  process.exit(main(Bun.argv.slice(2)));
} catch (error) {
  if (error instanceof InputError) {
    console.error(`input error: ${error.message}\n\n${USAGE}`);
    process.exit(2);
  }
  throw error;
}
