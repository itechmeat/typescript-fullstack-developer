#!/usr/bin/env bun
/**
 * Finds places where data crosses a border without a Zod schema, and the
 * Zod traps that let wrong data through a schema.
 *
 *   bun border-scan.ts [paths...] [--root <dir>] [--env-module <file>]... [--skip <rule>]... [--json]
 *
 * Rules:
 *   json-cast            `.json() as T`, `.json<T>()`, `JSON.parse(...) as T`,
 *                        `<T>JSON.parse(...)`, also through `as unknown as T`
 *                        and on a member (`(await res.json()).user as T`):
 *                        outside data gets a type with no check
 *   env-read             `process.env`, `Bun.env`, `import.meta.env` read
 *                        outside the env module, `env` taken from process
 *                        or its import included: settings are not checked
 *                        once at startup. The five constants of Vite,
 *                        import.meta.env.BASE_URL, DEV, PROD, MODE and SSR,
 *                        are not settings: the build writes them, always
 *                        and with a known type. The whole environment given
 *                        to a check is the correct form and is not reported:
 *                        `Settings.parse(process.env)`, safeParse and their
 *                        async forms, and `parseEnv(process.env)` where the
 *                        file imports parseEnv from the env module. That
 *                        module is known by its file name in the import, not
 *                        through a file that exports it again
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
 *                        finally are not. Reported are the composed
 *                        schemas (z.object, z.array, z.union, z.enum and
 *                        their kin) and any schema, .extend() and .partial()
 *                        included, that is parsed with in the same
 *                        expression: `z.email().safeParse(x)`. Another one,
 *                        such as `const s = z.string()`, is not reported.
 *                        A getter of a recursive schema and the function
 *                        given to z.lazy (Zod 4 calls it once) are not
 *                        reported, nor is a named factory: a function whose
 *                        own name ends in Schema
 *
 * paths         files or folders. Default: the current folder. Folders
 *               named node_modules, dist, build, coverage, out and folders
 *               that start with a dot are skipped, and so are declaration
 *               files.
 * --root        start in this folder: the default paths, the paths and files
 *               named here and what is read next to the project count from it.
 * --env-module  a file allowed to read the environment. Repeatable. By
 *               default every file named env.ts, env.*.ts (any JS or TS
 *               extension) is allowed. The config file of a tool
 *               (*.config.*) is always allowed: it runs without the app.
 * --skip        a rule not to run. Repeatable.
 * --json        print one JSON object instead of text.
 *
 * Test files (*.test.*, *.spec.*, *.journey.*, files under a folder named
 * test, tests, __tests__ or e2e) and stories are checked only for
 * coerce-boolean: a test casts an answer to assert on it. Such a folder counts only inside the project: in the path
 * from the current folder, or from the scanned path when the file lies outside
 * the current folder; a folder above the project that happens to be called
 * tests does not make every file a test.
 *
 * Setting or deleting a variable (`process.env.TZ = "UTC"`) is a write, not
 * a read, and is not reported as env-read; a read on the same line still is.
 *
 * The scan blanks comments, the text of strings, template literals and JSX
 * and regular expression literals first, so such text never changes a
 * finding; the code inside `${ }` and `{ }` stays code. Zod is known by the
 * names the file imports it under, and by `z`. The scan does not run the
 * compiler. It misses a type given by an annotation
 * (`const u: User = JSON.parse(raw)`), a cast on a later line (`data as User`)
 * and a member of Zod imported under another name (`custom as check`); it can
 * report a function that builds a schema once on purpose (a factory called at
 * module level). Read each line; skip a rule for the project with --skip when
 * its findings are all intended.
 *
 * Exit codes:
 *   0  no finding
 *   1  at least one finding (each is listed)
 *   2  input error (missing or unreadable path, no JavaScript or TypeScript
 *      file under the paths, unknown rule, bad argument)
 *
 * Needs only Bun. It reads files and changes nothing.
 */

import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

const USAGE = `Usage: bun border-scan.ts [paths...] [--root <dir>] [--env-module <file>]... [--skip <rule>]... [--json]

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

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const SKIPPED_FOLDERS = new Set(["node_modules", "dist", "build", "coverage", "out"]);
const SOURCE_FILE = /\.[cm]?[jt]sx?$/;
const DECLARATION_FILE = /\.d\.[cm]?ts$/;
const TOOL_CONFIG = /\.config\.[cm]?[jt]s$/;
const ENV_FILE = /^env(\.[\w-]+)?\.[cm]?[jt]sx?$/;
const TEST_FILE = /\.(test|spec|journey)\.[cm]?[jt]sx?$/;
const TEST_FOLDERS = new Set(["test", "tests", "__tests__", "e2e"]);

/** Adds the source files under a path; a file or folder that is reached twice counts once. */
function collect(path: string, seen: Set<string>, into: string[]): void {
  let names: string[];
  try {
    const real = realpathSync(path);
    if (seen.has(real)) return;
    seen.add(real);
    if (!statSync(real).isDirectory()) {
      if (SOURCE_FILE.test(path) && !DECLARATION_FILE.test(path)) into.push(path);
      return;
    }
    names = readdirSync(real).toSorted();
  } catch (error) {
    // A link to nothing holds no code. Anything else is code that was not read.
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT"))
      throw new InputError(`cannot read ${path}: ${errorText(error)}`);
    console.error(`skipped: ${path} is a link to nothing`);
    return;
  }
  for (const name of names) {
    if (name.startsWith(".") || SKIPPED_FOLDERS.has(name)) continue;
    collect(join(path, name), seen, into);
  }
}

function readSource(file: string): string {
  try {
    return readFileSync(file, "utf8");
  } catch (error) {
    throw new InputError(`cannot read ${file}: ${errorText(error)}`);
  }
}

/** A character after which a slash starts a regular expression, and `<` a JSX tag. */
const VALUE_MAY_FOLLOW = /[=(,:;!&|?{}[\n+\-*%<>~^]/;
const KEYWORD_BEFORE_VALUE =
  /\b(return|typeof|case|do|else|in|of|void|delete|throw|new|await|yield|default)$/;
/** What stands before a string that names a module. */
const BEFORE_MODULE = /(?:\bfrom|\bimport|\b(?:import|require)\s*\()\s*$/;
/** The tag of a JSX element or fragment; `<T,>` and `<T extends X>` open the types of an arrow function. */
const JSX_TAG = /^<(?:>|([A-Za-z_$][\w$.:-]*)(?!\s*(?:,|=|extends\b))(\s*>)?)/;

/** Replaces every character but a line break with a space. */
function blank(piece: string): string {
  return piece.replace(/[^\n]/g, " ");
}

/**
 * Blanks comments, regular expression literals, the text of strings and
 * template literals and, with `jsx`, the text between tags. Keeps the
 * quotes, the code inside `${ }` and `{ }`, every line break (so offsets do
 * not move) and the strings that are names: a module, a key, `x["name"]`.
 */
export function blankNoise(text: string, jsx: boolean): string {
  let out = "";
  let index = 0;
  const keep = (to: number): void => {
    out += text.slice(index, to);
    index = Math.min(to, text.length);
  };
  const hide = (to: number): void => {
    out += blank(text.slice(index, to));
    index = Math.min(to, text.length);
  };
  const find = (what: string, from: number): number => {
    const at = text.indexOf(what, from);
    return at === -1 ? text.length : at;
  };
  const valueMayFollow = (): boolean => {
    const before = out.slice(-200).replace(/[ \t]+$/, "");
    return VALUE_MAY_FOLLOW.test(before.at(-1) ?? "\n") || KEYWORD_BEFORE_VALUE.test(before);
  };
  const isName = (value: string, after: number): boolean => {
    const before = out.slice(-80);
    if (BEFORE_MODULE.test(before)) return true;
    if (!/^[\w$]+$/.test(value)) return false;
    const rest = text.slice(after, after + 80);
    return /[{,]\s*$/.test(before)
      ? /^\s*:/.test(rest)
      : /[\w$)\]]\s*(?:\?\.\s*)?\[\s*$/.test(before) && /^\s*\]/.test(rest);
  };
  const string = (quote: string): void => {
    let end = index + 1;
    while (end < text.length && text[end] !== quote && text[end] !== "\n")
      end += text[end] === "\\" ? 2 : 1;
    const name = isName(text.slice(index + 1, end), end + 1);
    keep(index + 1);
    if (name) keep(end);
    else hide(end);
    if (text[index] === quote) keep(index + 1);
  };
  const braces = (): void => {
    keep(index + 1);
    code(true);
    keep(index + 1);
  };
  const template = (): void => {
    keep(index + 1);
    while (index < text.length) {
      let end = index;
      while (end < text.length && text[end] !== "`" && !text.startsWith("${", end))
        end += text[end] === "\\" ? 2 : 1;
      hide(end);
      const inserted = text[index] === "$";
      keep(index + 1);
      if (!inserted) return;
      braces();
    }
  };
  const regex = (): void => {
    let end = index + 1;
    let inClass = false;
    while (end < text.length && text[end] !== "\n" && (inClass || text[end] !== "/")) {
      if (text[end] === "[") inClass = true;
      else if (text[end] === "]") inClass = false;
      end += text[end] === "\\" ? 2 : 1;
    }
    keep(index + 1);
    hide(end);
    if (text[index] === "/") keep(index + 1);
  };
  const startsElement = (): boolean => {
    const tag = JSX_TAG.exec(text.slice(index, index + 200));
    if (tag === null || !valueMayFollow()) return false;
    // `<T>(value: T) => ...` in a type looks like a tag that is never closed.
    const [, name = "", closed] = tag;
    return (name !== "" && closed === undefined) || text.includes(`</${name}`, index);
  };
  const element = (): void => {
    keep(index + 1);
    while (index < text.length && text[index] !== ">") {
      const char = text.charAt(index);
      if (char === '"' || char === "'") {
        keep(index + 1);
        hide(find(char, index));
        keep(index + 1);
      } else if (char === "{") braces();
      else if (text.startsWith("/*", index)) hide(find("*/", index + 2) + 2);
      else if (text.startsWith("//", index)) hide(find("\n", index));
      else if (text.startsWith("/>", index)) {
        keep(index + 2);
        return;
      } else if (char === "<" && out.trimEnd().endsWith("=")) element();
      else {
        // The type arguments of a component: `<List<Item<Id>> items={items}>`.
        let depth = 0;
        do {
          if (text[index] === "<") depth += 1;
          else if (text[index] === ">" && text[index - 1] !== "=") depth -= 1;
          keep(index + 1);
        } while (depth > 0 && index < text.length);
      }
    }
    keep(index + 1);
    while (index < text.length) {
      const next = text.slice(index).search(/[<{]/);
      hide(next === -1 ? text.length : index + next);
      if (text[index] === "{") braces();
      else if (text.startsWith("</", index)) {
        keep(find(">", index) + 1);
        return;
      } else if (index < text.length) element();
    }
  };
  /** Reads code; a nested call stops at the `}` that closes it. */
  const code = (nested: boolean): void => {
    let depth = 0;
    while (index < text.length) {
      const char = text.charAt(index);
      if (text.startsWith("//", index)) hide(find("\n", index));
      else if (text.startsWith("/*", index)) hide(find("*/", index + 2) + 2);
      else if (char === '"' || char === "'") string(char);
      else if (char === "`") template();
      else if (char === "/" && valueMayFollow()) regex();
      else if (char === "<" && jsx && startsElement()) element();
      else {
        if (char === "{") depth += 1;
        else if (char === "}") {
          if (nested && depth === 0) return;
          depth -= 1;
        }
        keep(index + 1);
      }
    }
  };
  code(false);
  return out;
}

/** Files that may hold JSX. */
const JSX_FILE = /\.(?:[jt]sx|[cm]?js)$/;

const ZOD_MODULE = `["'](?:zod|zod/mini|zod/v4|zod/v4-mini|zod/v4/mini|@zod/mini)["']`;
const ZOD_IMPORT = new RegExp(
  `\\bimport\\s*([^;'"()]*?)\\s*from\\s*${ZOD_MODULE}|` +
    `([\\w$]+|\\{[^{}]*\\})\\s*=\\s*(?:await\\s+import|require)\\s*\\(\\s*${ZOD_MODULE}`,
  "g",
);

const oneOf = (names: Iterable<string>): string => [...names].join("|").replaceAll("$", "\\$");

/**
 * A pattern for "a member of Zod": `z.`, every other name the file gives to
 * the module, and the place before a member that is imported by its own name.
 */
function zodMember(code: string): string {
  const spaces = new Set(["z"]);
  const members = new Set<string>();
  for (const [, imported = "", assigned = ""] of code.matchAll(ZOD_IMPORT)) {
    const clause = imported || assigned;
    const whole = /^(?:type\s+)?(?:\*\s*as\s+)?([\w$]+)/.exec(clause)?.[1];
    if (whole !== undefined) spaces.add(whole);
    for (const item of /\{([^}]*)\}/.exec(clause)?.[1]?.split(",") ?? []) {
      const [name = "", local = name] = item.trim().split(/\s+as\s+|\s*:\s*/);
      if (name === "z" || name === "default") spaces.add(local);
      else if (/^[\w$]+$/.test(name) && local === name) members.add(name);
    }
  }
  const member = members.size > 0 ? `|(?<![\\w$.])(?=(?:${oneOf(members)})\\b)` : "";
  return `(?:\\b(?:${oneOf(spaces)})\\s*\\.\\s*${member})`;
}

/** Keywords whose parenthesised head opens a block that is not a function body. */
const BLOCK_HEAD = /\b(if|for|while|switch|catch|with)\s*(await\s*)?$/;
/** A class that extends a call, `class A extends mixin(B) {`: its body is no function body. */
const CLASS_HEAD = /\bclass\b[^;{}]*\bextends\b[^;{}]*$/;
const GETTER = /\bget\s+(?:#?[\w$]+|"[^"]*"|'[^']*'|\[[^\]]*\])$/;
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
  if (BLOCK_HEAD.test(head) || CLASS_HEAD.test(head)) return none;
  return { fn: true, getter: GETTER.test(head), head: paren };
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

/** Whether code without semicolons ends a statement at the line break at `at`. */
function endsStatement(code: string, at: number): boolean {
  const before = code.slice(Math.max(0, at - 200), at).trimEnd();
  const after = code.slice(at, at + 400).trimStart();
  return (
    /(?:[\w$)\]}"'`]|[^\s=]>)$/.test(before) &&
    !/\b(?:return|typeof|await|new|in|of|instanceof|as|satisfies|extends|keyof|is|case|yield)$/.test(
      before,
    ) &&
    /^(?!(?:in|of|instanceof|as|satisfies|is|extends)\b)[A-Za-z_$"'@]/.test(after)
  );
}

/** `function userSchema(`, `const userSchema = (`: a function that exists to build a schema. */
const FACTORY =
  /\b(?:function\s+[\w$]*[sS]chema\s*(?:<[^()]*>\s*)?|(?:const|let)\s+[\w$]*[sS]chema\s*(?::[^=;]*)?=\s*(?:async\s*)?(?:<[^()]*>\s*)?)(?=\()/g;

/** The offsets where the body of each named factory starts and ends. */
function factoriesIn(code: string): (readonly [number, number])[] {
  return [...code.matchAll(FACTORY)].flatMap((match) => {
    const parameters = closing(code, match.index + match[0].length);
    if (parameters < 0) return [];
    const body = /^\s*(?::[^={;]*)?(=>\s*)?([({])?/.exec(code.slice(parameters + 1));
    if (body === null || (body[1] === undefined && body[2] !== "{")) return [];
    const start = parameters + 1 + body[0].length;
    if (body[2] !== undefined) return [[start, closing(code, start - 1)] as const];
    const end = code.slice(start).search(/;|\n\s*\n|\n(?=\S)/);
    return [[start, end < 0 ? code.length : start + end] as const];
  });
}

/** The given schema calls that run inside a function body, getters and z.lazy excluded. */
function insideFunctions(code: string, zod: string, calls: ReadonlySet<number>): number[] {
  const lazyCall = new RegExp(`${zod}lazy\\s*$`);
  const stack: Frame[] = [];
  const found: number[] = [];
  // An `=>` frame ends where its expression ends: at `,` or `;` of its level, at a closing bracket
  // or at a line break that ends the statement.
  const endExpressions = (): void => {
    while (stack.at(-1)?.kind === "=>") stack.pop();
  };
  const insideLazyCall = (): boolean => {
    const top = stack.at(-1);
    return top?.kind === "(" && top.lazy;
  };
  for (let index = 0; index < code.length; index += 1) {
    const char = code.charAt(index);
    if (calls.has(index) && stack.some((frame) => frame.fn) && !stack.some((frame) => frame.once))
      found.push(index);
    if (char === "(" || char === "[") {
      stack.push({
        kind: char,
        start: index,
        fn: false,
        once: false,
        lazy: char === "(" && lazyCall.test(code.slice(Math.max(0, index - 40), index)),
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
    } else if (char === "\n") {
      if (stack.at(-1)?.kind === "=>" && endsStatement(code, index)) endExpressions();
    } else if (char === "=" && code[index + 1] === ">") {
      index += 1;
      while (/\s/.test(code.charAt(index + 1))) index += 1;
      // A block body is classified at its `{`; an expression body is a frame of its own.
      if (code[index + 1] !== "{")
        stack.push({ kind: "=>", start: index, fn: true, once: insideLazyCall(), lazy: false });
    }
  }
  return found;
}

/** The offset of the bracket that closes the one at `open`, or -1. */
function closing(code: string, open: number): number {
  let depth = 0;
  for (let index = open; index < code.length; index += 1) {
    const char = code.charAt(index);
    if ("([{".includes(char)) depth += 1;
    else if (")]}".includes(char)) {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}

/** The offset after the type arguments at `open`, or `open` when there are none. */
function afterTypes(code: string, open: number): number {
  if (code[open] !== "<") return open;
  let depth = 0;
  for (let index = open; index < code.length && index - open < REACH; index += 1) {
    if (code[index] === "<") depth += 1;
    else if (code[index] === ">" && code[index - 1] !== "=") {
      depth -= 1;
      if (depth === 0) return index + 1;
    }
  }
  return open;
}

/** What stands before a `(` that only groups and calls no function. */
const GROUPS = /(?:^|[^\w$)\]>\s]|=>|\b(?:return|await|typeof|case|yield|of|in|else|default))\s*$/;
/** `as T`; `as const` and a single `as unknown` claim nothing. */
const CLAIM = /^\s*as\s+(?!const\b)(?!unknown\b(?!\s*\)?\s*as\b))/;
/** `<T>` before the call, its receiver and its `await`. */
const CLAIM_BEFORE =
  /(?:[=(,:?;{[&|>]|\breturn)\s*<(?!unknown>)[A-Za-z_$[{][^;()=]*>\s*\(?\s*(?:await\s+)?[\w$.]*$/;

/** The offset after the value read from a call that ends before `from`: `.catch()`, members, grouping brackets. */
function afterValue(code: string, from: number): number {
  let at = from;
  for (;;) {
    const rest = code.slice(at, at + 200);
    const step =
      /^\s*!(?!=)/.exec(rest) ??
      /^\s*\??\.\s*[\w$]+(?![\w$])(?!\s*(?:[(<`]|\?\.\s*\())/.exec(rest) ??
      /^\s*(?:\?\.\s*)?\[[^\]]*\]/.exec(rest);
    const rescue = /^\s*\??\.\s*catch\s*(?=\()/.exec(rest);
    const group = /^\s*(?=\))/.exec(rest);
    if (step !== null) at += step[0].length;
    else if (rescue !== null) {
      const end = closing(code, at + rescue[0].length);
      if (end < 0) return at;
      at = end + 1;
    } else if (group !== null) {
      const close = at + group[0].length;
      const open = openingParen(code, close);
      if (open < 0 || !GROUPS.test(code.slice(Math.max(0, open - 40), open))) return at;
      at = close + 1;
    } else return at;
  }
}

/** Outside data that gets a type: from a cast, or from the type argument of `.json<T>()`. */
function jsonCasts(code: string, jsx: boolean): number[] {
  const found: number[] = [];
  for (const match of code.matchAll(/\bJSON\s*\.\s*parse\s*(?=\()|\.\s*json\s*(?=[<(])/g)) {
    const types = match.index + match[0].length;
    const open = afterTypes(code, types);
    const close = code[open] === "(" ? closing(code, open) : -1;
    if (close < 0) continue;
    // With an argument, `.json(value)` sends data.
    if (match[0].startsWith(".") && code.slice(open + 1, close).trim() !== "") continue;
    const typed = open > types && !/^<\s*unknown\s*>$/.test(code.slice(types, open));
    const before = code.slice(Math.max(0, match.index - 300), match.index);
    const at = afterValue(code, close + 1);
    if (typed || CLAIM.test(code.slice(at, at + 200)) || (!jsx && CLAIM_BEFORE.test(before)))
      found.push(match.index);
  }
  return found;
}

const ENV =
  /\b(?:process|Bun|import\s*\.\s*meta)\s*(?:\??\.\s*env(?![\w$])|(?:\?\.)?\s*\[\s*["']env["']\s*\])/g;
/** `const { env } = process`. */
const ENV_TAKEN =
  /\{\s*(?:[^{}]*,\s*)?env\s*(?::\s*(?:[\w$]+|\{[^{}]*\})\s*)?(?:,[^{}]*)?\}\s*=\s*(?:process|Bun)(?![\w$]|\s*[.?([])/g;
/** `import { env } from "node:process"`. */
const ENV_IMPORTED =
  /\bimport\s*(?!type\b)(?:[\w$]+\s*,\s*)?\{\s*(?:[^{}]*,\s*)?env\s*(?:as\s[^{}]*|,[^{}]*)?\}\s*from\s*["'](?:node:process|process|bun)["']/g;
const ENV_MEMBER = /^\s*(?:\??\.\s*([\w$]+)|(?:\?\.)?\s*\[\s*(?:["']([\w$]*)["']|[^\]]*)\s*\])/;
const VITE_CONSTANTS = new Set(["BASE_URL", "DEV", "PROD", "MODE", "SSR"]);

/** `import a, { b as c } from "..."` and `import * as d from "..."`. */
const IMPORT = /\bimport\s+(?!type\b)([\w$*\s{},]+?)\s*from\s*["']([^"']+)["']/g;
const EXTENSION = /\.[cm]?[jt]sx?$/;

/** Whether an import path names an env module: one given by --env-module, else a file named env. */
function namesEnvModule(spec: string, file: string, envModules: ReadonlySet<string>): boolean {
  if (envModules.size === 0) return ENV_FILE.test(`${basename(spec).replace(EXTENSION, "")}.ts`);
  const bare = (path: string): string => path.replace(EXTENSION, "").replace(/[\\/]index$/, "");
  const modules = [...envModules].map(bare);
  if (spec.startsWith(".")) return modules.includes(bare(resolve(dirname(file), spec)));
  // An alias such as `@/config/settings`: the folder it stands for is not known here.
  const tail = bare(spec.replace(/^(?:[@~#]\/|#|\/)/, ""));
  return modules.some((path) => path.split(sep).join("/").endsWith(`/${tail}`));
}

/** The names a file imports from the env module. */
function envImports(code: string, file: string, envModules: ReadonlySet<string>): Set<string> {
  const names = new Set<string>();
  for (const [, clause = "", spec = ""] of code.matchAll(IMPORT)) {
    if (!namesEnvModule(spec, file, envModules)) continue;
    for (const part of clause.split(/[{},]/)) {
      const name = /([\w$]+)\s*$/.exec(part)?.[1];
      if (name !== undefined && !/^\s*type\s/.test(part)) names.add(name);
    }
  }
  return names;
}

/** The text before the call that has the value at `from`..`to` as a whole argument, else "". */
function calleeOf(code: string, from: number, to: number): string {
  if (!/^\s*[,)]/.test(code.slice(to, to + 200))) return "";
  if (!/[(,]\s*$/.test(code.slice(Math.max(0, from - 200), from))) return "";
  let depth = 0;
  for (let index = from - 1; index >= 0; index -= 1) {
    const char = code.charAt(index);
    if (")]}".includes(char)) depth += 1;
    else if ("([{".includes(char)) {
      if (depth === 0)
        return char === "(" ? code.slice(Math.max(0, index - 200), index).trimEnd() : "";
      depth -= 1;
    }
  }
  return "";
}

/** Whether the call checks what it is given: a schema that parses, or a function of the env module. */
function checksEnv(callee: string, names: ReadonlySet<string>): boolean {
  const called = callee.replace(/<[^()]*>$/, "").trimEnd();
  if (/(?<!\bJSON\s*)\.\s*(?:parse|safeParse|parseAsync|safeParseAsync)$/.test(called)) return true;
  const [, before = "", name = ""] =
    /(\bfunction\s+)?(?<![\w$.]\s*)([\w$]+)(?:\s*\.\s*[\w$]+)?$/.exec(called) ?? [];
  return before === "" && names.has(name);
}

/** Reads of the environment. Setting or deleting a variable is none, nor is a constant of Vite. */
function envReads(code: string, checks: ReadonlySet<string>): number[] {
  const found = [...code.matchAll(ENV_TAKEN), ...code.matchAll(ENV_IMPORTED)].map(
    (match) => match.index,
  );
  for (const match of code.matchAll(ENV)) {
    const before = code.slice(Math.max(0, match.index - 400), match.index);
    const end = match.index + match[0].length;
    const rest = code.slice(end, end + 400);
    const member = ENV_MEMBER.exec(rest);
    if (member !== null) {
      if (/\bdelete\s+$/.test(before)) continue;
      if (/^\s*=(?![=>])/.test(rest.slice(member[0].length))) continue;
    } else if (checksEnv(calleeOf(code, match.index, end), checks)) continue;
    if (match[0].startsWith("import")) {
      const taken = /\{([^{}]*)\}\s*=\s*$/.exec(before)?.[1]?.split(",") ?? [];
      const names =
        member === null
          ? taken.map((part) => part.split(/[:=]/)[0]?.trim() ?? "").filter((name) => name !== "")
          : [member[1] ?? member[2] ?? ""];
      if (names.length > 0 && names.every((name) => VITE_CONSTANTS.has(name))) continue;
    }
    found.push(match.index);
  }
  return found;
}

/** `z.custom<T>()` whose first argument is missing or undefined. */
function customsWithoutCheck(code: string, zod: string): number[] {
  return [...code.matchAll(new RegExp(`${zod}custom\\s*(?=[<(])`, "g"))]
    .filter((match) =>
      /^\s*\(\s*(?:undefined\s*)?[,)]/.test(
        code.slice(afterTypes(code, match.index + match[0].length)).slice(0, 200),
      ),
    )
    .map((match) => match.index);
}

const COMPOSED =
  "object|strictObject|looseObject|array|tuple|union|discriminatedUnion|xor|intersection|" +
  "record|partialRecord|looseRecord|map|set|enum|templateLiteral|codec|pipe";
const DERIVED = "extend|safeExtend|pick|omit|partial|exactPartial|required|catchall";
const PARSE = /^(?:parse|safeParse|parseAsync|safeParseAsync|validate|decode|encode)$/;

/** Whether the chain of members and calls at `from` builds something and parses with it at once. */
function parsesAtOnce(code: string, from: number): boolean {
  let at = from;
  let built = false;
  for (;;) {
    const name = /^\s*(?:\.\s*)?([\w$]+)\s*/.exec(code.slice(at, at + 200));
    if (name === null) return false;
    if (built && PARSE.test(name[1] ?? "")) return true;
    at = afterTypes(code, at + name[0].length);
    if (code[at] === "(") {
      const close = closing(code, at);
      if (close < 0) return false;
      at = close + 1;
      built = true;
    }
    if (!/^\s*\./.test(code.slice(at, at + 200))) return false;
  }
}

/** Where a schema is built: a composed one, or any that is parsed with in the same expression. */
function schemaCalls(code: string, zod: string): Set<number> {
  const calls = new Set<number>();
  for (const match of code.matchAll(new RegExp(`${zod}(?:${COMPOSED})\\s*\\(`, "g")))
    calls.add(match.index);
  for (const match of code.matchAll(new RegExp(`${zod}(?=[a-z])`, "g")))
    if (parsesAtOnce(code, match.index + match[0].length)) calls.add(match.index);
  for (const match of code.matchAll(new RegExp(`(?<=[\\w$]\\s*)\\.\\s*(?:${DERIVED})\\s*\\(`, "g")))
    if (parsesAtOnce(code, match.index)) calls.add(match.index);
  return calls;
}

const offsets = (code: string, pattern: string): number[] =>
  [...code.matchAll(new RegExp(pattern, "g"))].map((match) => match.index);

/** One finder per rule: the offsets of its findings in the blanked code. */
const FINDERS: Record<
  RuleId,
  (code: string, zod: string, jsx: boolean, envNames: ReadonlySet<string>) => number[]
> = {
  "json-cast": (code, _, jsx) => jsonCasts(code, jsx),
  "env-read": (code, _, _jsx, envNames) => envReads(code, envNames),
  "coerce-boolean": (code, zod) => offsets(code, `${zod}coerce\\s*\\.\\s*boolean\\s*\\(`),
  "custom-without-check": customsWithoutCheck,
  "report-input": (code) => offsets(code, `\\breportInput\\b["']?\\s*:\\s*true\\b`),
  "schema-in-function": (code, zod) => {
    const factories = factoriesIn(code);
    return insideFunctions(code, zod, schemaCalls(code, zod)).filter(
      (at) => !factories.some(([start, end]) => at >= start && at <= end),
    );
  },
};

function scanFile(
  file: string,
  shown: string,
  inProject: string,
  active: ReadonlySet<RuleId>,
  envModules: ReadonlySet<string>,
): Finding[] {
  const original = readSource(file);
  const originalLines = original.split("\n");
  const jsx = JSX_FILE.test(file);
  const code = blankNoise(original, jsx);
  const zod = zodMember(code);
  const isTest =
    TEST_FILE.test(file) ||
    /\.stories\.[cm]?[jt]sx?$/.test(file) ||
    inProject.split(sep).some((part) => TEST_FOLDERS.has(part));
  const isEnvModule =
    envModules.has(file) || (envModules.size === 0 && ENV_FILE.test(basename(file)));
  const envNames = envImports(code, file, envModules);
  const findings: Finding[] = [];
  for (const rule of active) {
    if (isTest && rule !== "coerce-boolean") continue;
    if (rule === "env-read" && (isEnvModule || TOOL_CONFIG.test(file))) continue;
    const at = FINDERS[rule](code, zod, jsx, envNames).map(
      (offset) => code.slice(0, offset).split("\n").length,
    );
    for (const line of new Set(at)) {
      findings.push({
        file: shown,
        line,
        rule,
        message: MESSAGES[rule],
        text: (originalLines[line - 1] ?? "").trim(),
      });
    }
  }
  return findings.toSorted((a, b) => a.line - b.line);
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

function main(argv: readonly string[]): number {
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(USAGE);
    return 0;
  }
  const paths: string[] = [];
  const envModules = new Set<string>();
  const skipped = new Set<RuleId>();
  let json = false;
  enterRoot(argv);
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === undefined) break;
    if (arg === "--root") index += 1;
    else if (arg === "--json") json = true;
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
  const seen = new Set<string>();
  const rootOf = new Map<string, string>();
  for (const path of paths) {
    if (!existsSync(path)) throw new InputError(`${path} does not exist`);
    const before = files.length;
    collect(resolve(path), seen, files);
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
  } else console.error(`error: ${errorText(error)}`);
  process.exit(2);
}
