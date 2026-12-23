#!/usr/bin/env bun
/**
 * Audits the routing of a React app on TanStack Router: guards that do not
 * guard, addresses no compiler checks, loaders that run too often, pages
 * that are not split, a title nobody renders.
 *
 *   bun route-audit.ts [<dir> | --root <dir>] [--rules <file>] [--strict] [--json]
 *
 * It reads the rules from assets/routing/audit-rules.json (next to this
 * script in the skill), every .ts, .tsx, .js and .jsx file under the root
 * and the index.html of the root. Links to folders are followed. Skipped:
 * node_modules, dist, build, coverage, out, hidden folders, stories, tests
 * (*.test.*, *.spec.*, *.test-d.ts, __tests__). A *.d.ts and a *.gen.ts file
 * are read only for the registration of the router: TanStack Start writes it
 * into the generated tree. A Start project without that file is not asked.
 *
 * Statements (the contract):
 *   1. Comments and the text between JSX tags never change what is reported.
 *      The text of strings is read only by a rule marked `"reads": "strings"`.
 *   2. A rule with onlyIfImports applies only to a file that imports one of
 *      those modules.
 *   3. No file that imports @tanstack/react-router under the root is an
 *      input error, never a pass.
 *   4. An alias or a namespace in the import of the router, and another name
 *      for the result of useNavigate() or useRouter(), hides nothing.
 *
 * Not seen: route options, a destination or a component that comes from a
 * variable or another file. An address given to `location` that has a scheme or
 * a name ending in url or href is taken for a way out of the app, and an effect
 * that opens a connection for one that navigates when a message arrives.
 *
 * The audit reads text with patterns and cannot see types: a finding is a
 * question to answer. Read the reference it names. It changes nothing.
 *
 * Exit codes:
 *   0  no finding of severity error (and no finding at all with --strict)
 *   1  error findings (or any finding with --strict)
 *   2  input error (bad argument, missing root, no routed source, unreadable
 *      rule list)
 *
 * Needs: Bun. No other dependency.
 */

import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";

type Severity = "error" | "warning";

interface Rule {
  readonly id: string;
  readonly severity: Severity;
  readonly kind: "call" | "text" | "shape" | "project";
  readonly message: string;
  readonly fix: string;
  readonly reference: string;
  readonly callee?: string;
  readonly pattern?: string;
  readonly forbid?: readonly string[];
  readonly requireAll?: readonly string[];
  readonly onlyIfImports?: readonly string[];
  readonly reads?: "code" | "strings";
}

interface Finding {
  readonly rule: string;
  readonly severity: Severity;
  readonly file: string;
  readonly line: number;
  readonly message: string;
  readonly fix: string;
  readonly reference: string;
}

interface SourceFile {
  readonly shown: string;
  /** Comments, JSX text, string text and regex literals blanked; template `${ }` kept. Lines kept. */
  readonly code: string;
  /** The same with the text of strings, at the same positions. */
  readonly withStrings: string;
  readonly imports: ReadonlySet<string>;
  /** A *.d.ts file: it can only register the router. */
  readonly declaration: boolean;
}

class InputError extends Error {}

const ROUTER = "@tanstack/react-router";
const START = "@tanstack/react-start";
const QUERY = "@tanstack/react-query";

const USAGE = `Usage: bun route-audit.ts [<dir>] [options]

Audits the routing of a React app on TanStack Router. Changes nothing.

  --root <dir>    the project folder, also as <dir> (default: the current directory)
  --rules <file>  another rule list (default: assets/routing/audit-rules.json of the skill)
  --strict        a warning also fails the run
  --json          print the findings as JSON
  --help          print this text

Exit codes: 0 no error finding, 1 error findings (or any finding with
--strict), 2 input error.`;

const CODE_FILE = /\.[jt]sx?$/;
const NOT_APP_CODE = /\.(?:test|spec|test-d|stories|gen)\./;
/** An effect that opens a connection navigates when a message arrives, not when it runs. */
const OPENS_CONNECTION = /\bnew\s+(?:WebSocket|EventSource|BroadcastChannel|SharedWorker)\b/;
const GENERATED = /\.gen\.ts$/;
const SKIP_DIRS = new Set(["node_modules", "dist", "build", "coverage", "out", "__tests__"]);

/** The project folder given without a name: one, and not next to --root. */
function onlyFolder(argv: readonly string[], folders: readonly string[]): string | undefined {
  const [folder] = folders;
  if (folder === undefined) return undefined;
  if (folders.length > 1 || argv.includes("--root"))
    throw new InputError(`one project folder, as <dir> or as --root <dir>, not both: ${folder}`);
  if (statSync(folder, { throwIfNoEntry: false })?.isFile() === true)
    throw new InputError(`${folder} is a file: give the project folder, route-audit.ts <dir>`);
  return resolve(folder);
}

function parseArgs(argv: readonly string[]) {
  const folders: string[] = [];
  const options = {
    root: process.cwd(),
    rules: join(import.meta.dir, "../../assets/routing/audit-rules.json"),
    strict: false,
    json: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const value = () => {
      const next = argv[++i];
      if (next === undefined || next.startsWith("--")) throw new InputError(`${arg} needs a value`);
      return next;
    };
    if (arg === "--root") options.root = resolve(value());
    else if (arg === "--rules") options.rules = resolve(value());
    else if (arg === "--strict") options.strict = true;
    else if (arg === "--json") options.json = true;
    else if (arg === "--help" || arg === "-h") options.help = true;
    else if (arg !== undefined && /^[^-]/.test(arg)) folders.push(arg);
    else throw new InputError(`unknown argument: ${arg}`);
  }
  options.root = onlyFolder(argv, folders) ?? options.root;
  return options;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const isStringList = (value: unknown): value is readonly string[] =>
  Array.isArray(value) && value.every((entry) => typeof entry === "string");

function isRule(value: unknown): value is Rule {
  if (!isRecord(value)) return false;
  const { id, severity, kind, message, fix, reference, callee, pattern, reads } = value;
  const optionalList = (key: string) => value[key] === undefined || isStringList(value[key]);
  return (
    typeof id === "string" &&
    (severity === "error" || severity === "warning") &&
    ((kind === "call" && typeof callee === "string") ||
      (kind === "text" && typeof pattern === "string") ||
      (kind === "shape" && SHAPES[id] !== undefined) ||
      kind === "project") &&
    typeof message === "string" &&
    typeof fix === "string" &&
    typeof reference === "string" &&
    optionalList("forbid") &&
    optionalList("requireAll") &&
    optionalList("onlyIfImports") &&
    (reads === undefined || reads === "code" || reads === "strings")
  );
}

function loadRules(file: string): Rule[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new InputError(`cannot read the rule list ${file}: ${String(error)}`);
  }
  const rules = isRecord(parsed) ? parsed["rules"] : undefined;
  if (!Array.isArray(rules) || rules.length === 0) throw new InputError(`${file}: no "rules" list`);
  return rules.map((rule: unknown) => {
    if (!isRule(rule))
      throw new InputError(`${file}: malformed rule ${JSON.stringify(rule).slice(0, 80)}`);
    const { callee = "", pattern = "", forbid = [], requireAll = [] } = rule;
    try {
      for (const source of [callee, pattern, ...forbid, ...requireAll]) RegExp(source);
    } catch (error) {
      throw new InputError(`${file}: rule ${rule.id}: ${String(error)}`);
    }
    return rule;
  });
}

/**
 * Blanks what is not code, keeping every line break and position: comments,
 * the text between JSX tags, the text of string and template literals, regex
 * literals. The expressions inside `${ }` and the braces of JSX stay code,
 * and the backticks and `${` `}` stay, so a rule can still see that a
 * template has a substitution.
 */
export function blank(text: string, keepStrings = false): string {
  const out = text.split("");
  const hide = (from: number, to: number) => {
    for (let k = from; k < Math.min(to, out.length); k++) if (out[k] !== "\n") out[k] = " ";
  };
  let i = 0;
  let previous = "";
  /** A regex or a JSX tag may start here: no value stands before it. */
  const valueMayStart = () =>
    /^$|[(,=:[!&|?{};+\-*%>~^]$/.test(previous) ||
    /^(?:return|typeof|case|do|else|in|of|void|yield|await|default)$/.test(previous);
  const endOf = (mark: string, from: number, length = mark.length) => {
    const end = text.indexOf(mark, from);
    return end === -1 ? text.length : end + length;
  };

  /** At a comment: hides it and returns true. */
  const comment = (): boolean => {
    if (text[i] !== "/" || (text[i + 1] !== "/" && text[i + 1] !== "*")) return false;
    const stop = text[i + 1] === "/" ? endOf("\n", i, 0) : endOf("*/", i + 2);
    hide(i, stop);
    i = stop;
    return true;
  };

  /** At a quote. A string of an attribute may span lines and has no escapes. */
  const string = (attribute = false): void => {
    const quote = text[i]!;
    const start = ++i;
    if (attribute) i = endOf(quote, i, 0);
    else
      while (i < text.length && text[i] !== quote && text[i] !== "\n")
        i += text[i] === "\\" ? 2 : 1;
    if (!keepStrings) hide(start, i);
    i++;
    previous = '"';
  };

  const template = (): void => {
    i++;
    while (i < text.length && text[i] !== "`") {
      if (text[i] === "$" && text[i + 1] === "{") {
        i++;
        braces();
      } else {
        const length = text[i] === "\\" ? 2 : 1;
        if (!keepStrings) hide(i, i + length);
        i += length;
      }
    }
    i++;
    previous = "`";
  };

  const regex = (): void => {
    const start = ++i;
    let inClass = false;
    while (i < text.length && text[i] !== "\n" && (inClass || text[i] !== "/")) {
      if (text[i] === "[") inClass = true;
      else if (text[i] === "]") inClass = false;
      i += text[i] === "\\" ? 2 : 1;
    }
    hide(start, i);
    i++;
    while (/[a-z]/i.test(text[i] ?? "")) i++;
    previous = "/";
  };

  /** At "{": code up to its "}". */
  const braces = (): void => {
    i++;
    previous = "{";
    code(true);
    i++;
    previous = "}";
  };

  /** At "<" of an element with a closing tag or "/>". False for a type parameter: `<T>(x: T) => T`. */
  const element = (): boolean => {
    const name = /^<([A-Za-z_$][\w$.:-]*(?!\s*,|\s+extends\b)(?=[\s/>])|(?=>))/.exec(
      text.slice(i, i + 200),
    )?.[1];
    if (name === undefined) return false;
    const closed = text.includes(`</${name}`, i);
    if (!closed && !text.includes("/>", i)) return false;
    i += 1 + name.length;
    while (i < text.length && text[i] !== ">") {
      if (text[i] === "{") braces();
      else if (text[i] === '"' || text[i] === "'") string(true);
      else if (!comment()) i++;
    }
    const empty = text[i - 1] === "/";
    i++;
    previous = '"';
    if (empty || !closed) return true;
    while (i < text.length) {
      if (text[i] === "{") braces();
      else if (text.startsWith("</", i)) {
        i = endOf(">", i);
        break;
      } else if (text[i] !== "<" || !element()) {
        hide(i, i + 1);
        i++;
      }
    }
    previous = '"';
    return true;
  };

  const code = (inBraces: boolean): void => {
    while (i < text.length) {
      const ch = text[i]!;
      if (comment()) continue;
      if (ch === "}" && inBraces) return;
      if (ch === "{") braces();
      else if (ch === '"' || ch === "'") string();
      else if (ch === "`") template();
      else if (ch === "/" && valueMayStart()) regex();
      else if (ch !== "<" || !valueMayStart() || !element()) {
        const word = /^[\w$]+/.exec(text.slice(i, i + 200))?.[0];
        if (!/\s/.test(ch)) previous = word ?? ch;
        i += word?.length ?? 1;
      }
    }
  };
  code(false);
  return out.join("");
}

function listFiles(root: string): string[] {
  const found: string[] = [];
  const seen = new Set<string>();
  const walk = (dir: string) => {
    // A link to a folder may lead to a folder that was read already, or back up.
    const real = realpathSync(dir);
    if (seen.has(real)) return;
    seen.add(real);
    for (const { name } of readdirSync(dir, { withFileTypes: true })) {
      if (name.startsWith(".") || SKIP_DIRS.has(name)) continue;
      const path = join(dir, name);
      const stat = statSync(path, { throwIfNoEntry: false });
      if (stat?.isDirectory() === true) walk(path);
      else if (stat === undefined || !CODE_FILE.test(name)) continue;
      else if (GENERATED.test(name) || !NOT_APP_CODE.test(name)) found.push(path);
    }
  };
  walk(root);
  return found.toSorted();
}

const lineOf = (code: string, index: number): number => code.slice(0, index).split("\n").length;

/** The text of the arguments of the call whose "(" is at `open`, or undefined if unclosed. */
function argumentsText(code: string, open: number): string | undefined {
  let depth = 0;
  for (let i = open; i < code.length; i++) {
    const ch = code[i];
    if (ch === "(" || ch === "[" || ch === "{") depth++;
    else if (ch === ")" || ch === "]" || ch === "}") {
      depth--;
      if (depth === 0) return code.slice(open + 1, i);
    }
  }
  return undefined;
}

interface Import {
  readonly module: string;
  /** What stands between `import` and `from`. */
  readonly clause: string;
}

function importsOf(code: string, raw: string): Import[] {
  const imports: Import[] = [];
  // Module names are string text, blanked in `code`: read them from the raw text at the same places.
  for (const match of code.matchAll(
    /\b(?:import\s+([\w$\s{},*]*?)\s*from|from|import)\s*\(?\s*["']/g,
  )) {
    const start = match.index + match[0].length;
    const end = raw.indexOf(raw[start - 1]!, start);
    if (end > start) imports.push({ module: raw.slice(start, end), clause: match[1] ?? "" });
  }
  return imports;
}

/** Names of the router that the rules look for. The same name from another package is another thing. */
const ROUTER_NAME = /^(?:redirect|notFound|Navigate|useRouterState|useMatches|createRouter)$/;

/**
 * Gives the things of the router the names the rules know. The edits are
 * found in the code and made in both texts, so positions stay equal.
 */
function withRouterNames(texts: readonly [string, string], imports: readonly Import[]) {
  const [code] = texts;
  const names = new Map<string, string>();
  const spaces: string[] = [];
  for (const { module, clause } of imports) {
    const space = /\*\s*as\s+([\w$]+)/.exec(clause)?.[1];
    if (module === ROUTER && space !== undefined) spaces.push(space);
    for (const [, name = "", alias = name] of (/\{([^}]*)\}/.exec(clause)?.[1] ?? "").matchAll(
      /([\w$]+)(?:\s+as\s+([\w$]+))?\s*(?:,|$)/g,
    ))
      if (module === ROUTER) names.set(alias, name);
      else if (ROUTER_NAME.test(alias)) names.set(alias, `other_${alias}`);
  }
  for (const [, name = "", hook] of code.matchAll(
    /\b(?:const|let)\s+([\w$]+)\s*=\s*(?:[\w$]+\s*\.\s*)*use(Navigate|Router)\s*\(/g,
  ))
    names.set(name, hook === "Navigate" ? "navigate" : "router");

  const edits: (readonly [from: number, to: number, text: string])[] = [];
  for (const { 0: word, index } of code.matchAll(/(?<![\w$.])[A-Za-z_$][\w$]*/g)) {
    const end = index + word.length;
    const name = names.get(word);
    if (name !== undefined && name !== word) edits.push([index, end, name]);
    else if (spaces.includes(word) && code[end] === ".") edits.push([index, end + 1, ""]);
  }
  return texts.map((text) => {
    let result = "";
    let at = 0;
    for (const [from, to, name] of edits) {
      result += text.slice(at, from) + name;
      at = to;
    }
    return result + text.slice(at);
  });
}

function readSource(root: string, path: string): SourceFile {
  const raw = readFileSync(path, "utf8");
  const blanked = blank(raw);
  const imports = importsOf(blanked, raw);
  const [code = "", withStrings = ""] = withRouterNames([blanked, blank(raw, true)], imports);
  return {
    shown: relative(root, path),
    code,
    withStrings,
    imports: new Set(imports.map(({ module }) => module)),
    declaration: path.endsWith(".d.ts") || GENERATED.test(path),
  };
}

const found = (rule: Rule, file: string, line: number): Finding => ({
  rule: rule.id,
  severity: rule.severity,
  file,
  line,
  message: rule.message,
  fix: rule.fix,
  reference: rule.reference,
});

/** The end of the expression that starts at `from`: a comma, a semicolon or an open closing bracket. */
function expressionEnd(code: string, from: number): number {
  let depth = 0;
  for (let i = from; i < code.length; i++) {
    const ch = code[i]!;
    if ("([{".includes(ch)) depth++;
    else if (")]}".includes(ch) && --depth < 0) return i;
    else if (depth === 0 && (ch === "," || ch === ";")) return i;
  }
  return code.length;
}

/** The arguments of an Effect without the handlers it only registers. */
function withoutHandlers(args: string): string {
  let rest = args;
  const cut = (from: number, to: number) => {
    rest = rest.slice(0, from) + " ".repeat(to - from) + rest.slice(to);
  };
  const names = new Set<string>();
  if (OPENS_CONNECTION.test(args)) return "";
  for (const match of args.matchAll(/\b(?:(?:add|remove)EventListener|subscribe|on|off)\s*\(/g)) {
    const open = match.index + match[0].length - 1;
    const registered = argumentsText(args, open) ?? "";
    for (const [name] of registered.matchAll(/(?<=,\s*)[\w$]+(?=\s*(?:,|$))/g)) names.add(name);
    cut(open + 1, open + 1 + registered.length);
  }
  for (const name of names) {
    const own = new RegExp(`\\b(?:const\\s+${name}\\s*=|function\\s+${name}\\s*(?=\\())`).exec(
      rest,
    );
    if (own === null) continue;
    const from = own.index + own[0].length;
    const end = own[0].startsWith("const")
      ? expressionEnd(rest, from)
      : rest.indexOf("{", from) + (argumentsText(rest, rest.indexOf("{", from)) ?? "").length;
    const called = new RegExp(`(?<!function\\s+)\\b${name}\\s*\\(`);
    if (!called.test(rest.slice(0, from) + rest.slice(end))) cut(from, end);
  }
  return rest;
}

/**
 * Calls of redirect() and notFound() whose result is dropped: a statement of
 * its own, also after `await`, `case x:` or as a branch of `&&` and `? :`.
 */
function droppedRedirects(code: string): number[] {
  return [...code.matchAll(/(?<![\w$.])(?:redirect|notFound)\s*(?:<[^()]*>)?\(/g)].flatMap(
    ({ 0: text, index }) => {
      const open = index + text.length - 1;
      const args = argumentsText(code, open);
      if (args === undefined || /\bthrow\s*:\s*true\b/.test(args)) return [];
      const before = code
        .slice(0, index)
        .replace(/\b(?:await|void)\s+$/, "")
        .trimEnd();
      const after = code.slice(open + args.length + 2).trimStart();
      // A method or a function of this name: `redirect(url: string) {`, `redirect(url: string): void`.
      if (after.startsWith("{") || (after.startsWith(":") && !before.endsWith("?"))) return [];
      if (/(?:^|[;{})\]"'`]|\b(?:else|do))$/.test(before)) return [index];
      if (!/(?:&&|\|\||\?\?|[?:])$/.test(before))
        // A word that ends the line above is another statement, except for these.
        return /[\w$]$/.test(before) &&
          !/\b(?:throw|return|yield|function|async|new|get|set|case|in|of)$/.test(before)
          ? [index]
          : [];
      // Back to where the statement or the value around the call starts.
      let start = before.length;
      for (let depth = 0; start > 0; start--) {
        const ch = before[start - 1]!;
        if (")]}".includes(ch)) {
          if (ch === "}" && depth === 0 && /^\s*\n/.test(before.slice(start))) break;
          depth++;
        } else if ("([{".includes(ch) && --depth < 0) break;
        else if (depth === 0 && (ch === ";" || ch === ",")) break;
        else if (depth === 0 && ch === "\n" && /[\w$)\]"'`]\s*$/.test(before.slice(0, start - 1)))
          if (!/^\s*(?:[?:&|.]|$)/.test(before.slice(start))) break;
      }
      const lead = before.slice(start).trimStart();
      if (/^(?:case\b[^?]*|default\s*):$/.test(lead)) return [index];
      const used = /^(?:return|throw|yield)\b|=>|(?<![=!<>])=(?!=)|^[\w$"'`\s]+:/.test(lead);
      return used || "([,".includes(before[start - 1] ?? ";") ? [] : [index];
    },
  );
}

/** Casts inside the destination of a link or a navigation. */
function castDestinations(code: string): number[] {
  const CAST = /\bas\s+(?:any|never)\b/;
  const calls = [
    ...code.matchAll(
      /(?<![\w$])(?:navigate|redirect|linkOptions|buildLocation|preloadRoute)\s*\(/g,
    ),
  ].map(({ 0: text, index }) => {
    const open = index + text.length - 1;
    return [open, open + (argumentsText(code, open) ?? "").length] as const;
  });
  return [...code.matchAll(/\b(?:to|params|search)\s*(?:=\s*\{|:)/g)].flatMap((match) => {
    const { index } = match;
    const from = index + match[0].length;
    const value = code.slice(from, expressionEnd(code, from));
    const inside =
      match[0].endsWith("{") || calls.some(([open, end]) => index > open && index < end);
    // Elsewhere only a cast of the value itself: `params: { parse: ... }` is no destination.
    return CAST.test(inside ? value : value.replaceAll(/\{[^]*\}/g, "")) ? [index] : [];
  });
}

/** loaderDeps that return the search object itself, under any name. */
function wholeSearch(code: string): number[] {
  return [...code.matchAll(/\bloaderDeps\s*(?::\s*(?:async\s*)?)?(?=[\w$(])/g)].flatMap((match) => {
    const from = match.index + match[0].length;
    const params =
      code[from] === "("
        ? (argumentsText(code, from) ?? "")
        : (/^[\w$]+(?=\s*=>)/.exec(code.slice(from))?.[0] ?? "");
    const bodyFrom = from + params.length + (code[from] === "(" ? 2 : 0);
    const body = code.slice(bodyFrom, expressionEnd(code, bodyFrom));
    const own = /^\s*\{[^}]*?\bsearch\s*(?::\s*([\w$]+)\s*)?[,}]/.exec(params);
    const object = /^\s*([\w$]+)/.exec(params)?.[1];
    if (own === null && object === undefined) return [];
    const name = own === null ? `${object}\\s*\\.\\s*search` : (own[1] ?? "search");
    // The value itself, not a field of it and not an argument: `pick(search)`.
    const whole = new RegExp(
      `(?:=>|\\breturn|[{,:]|\\.\\.\\.|(?<![\\w$]\\s*)\\()\\s*${name}\\s*(?:[,;})]|as\\b|\\n|$)`,
    );
    return whole.test(body) && !new RegExp(`,\\s*${name}\\s*\\)`).test(body) ? [match.index] : [];
  });
}

/** history.push() and replace() of a router, not of a list that is called history. */
function historyByHand({ code, imports }: SourceFile): number[] {
  const list = /\bhistory\s*(?::[^=;,)]*(?:\[\]|\bArray\b)|(?::[^=;]*)?=\s*\[)/;
  const own = [...imports].some((name) => /router|history/.test(name)) && !list.test(code);
  const calls = /\bhistory\s*\??\.\s*(?:(push|replace)|pushState|replaceState)\s*\(/g;
  return [...code.matchAll(calls)].flatMap(({ index, 1: ambiguous }) => {
    const before = code.slice(0, index).trimEnd();
    const known = /\b(?:router|useRouter\(\)|window|globalThis|self)\s*\??\.$/.test(before);
    const plain = own && (!before.endsWith(".") || /\bprops\s*\??\.$/.test(before));
    return ambiguous === undefined || known || plain ? [index] : [];
  });
}

/** The rules of kind `shape`: what they find in one file. */
const SHAPES: Readonly<Record<string, (file: SourceFile) => number[]>> = {
  "redirect-not-thrown": ({ code }) => droppedRedirects(code),
  "cast-destination": ({ code }) => castDestinations(code),
  "whole-search-in-deps": ({ code }) => wholeSearch(code),
  "history-by-hand": historyByHand,
};

function checkFile(file: SourceFile, rules: readonly Rule[]): Finding[] {
  const findings: Finding[] = [];
  for (const rule of rules) {
    if (rule.onlyIfImports?.some((name) => file.imports.has(name)) === false) continue;
    const code = rule.reads === "strings" ? file.withStrings : file.code;
    if (rule.kind === "text" && rule.pattern !== undefined) {
      for (const match of code.matchAll(new RegExp(rule.pattern, "g")))
        // Code inside a string is not code.
        if (file.code[match.index] === code[match.index])
          findings.push(found(rule, file.shown, lineOf(code, match.index)));
    } else if (rule.kind === "shape") {
      for (const index of SHAPES[rule.id]?.(file) ?? [])
        findings.push(found(rule, file.shown, lineOf(code, index)));
    } else if (rule.kind === "call" && rule.callee !== undefined) {
      const call = new RegExp(`(?<![\\w.$])(?:${rule.callee})\\s*(?:<[^()]*>)?\\s*\\(`, "g");
      for (const match of code.matchAll(call)) {
        const args = argumentsText(code, match.index + match[0].length - 1);
        if (args === undefined) continue;
        const now = rule.forbid === undefined ? "" : withoutHandlers(args);
        const forbidden = rule.forbid?.some((pattern) => new RegExp(pattern).test(now));
        // Options in a variable or a spread cannot be read here.
        const visible = /^\s*(?:$|\{(?![^]*\.\.\.))/.test(args);
        const missing =
          visible && rule.requireAll?.some((pattern) => !new RegExp(pattern).test(args));
        if (forbidden === true || missing === true)
          findings.push(found(rule, file.shown, lineOf(code, match.index)));
      }
    }
  }
  return findings;
}

interface RouteCall {
  readonly callee: string;
  readonly index: number;
  /** The first argument, with the text of strings: `"/subjects/"`. */
  readonly path: string;
  /** Every option written in the call: key, value and its place. */
  readonly options: ReadonlyMap<string, { readonly value: string; readonly index: number }>;
}

/** The calls that create a route or the router, with their options. */
function routeCalls({ code, withStrings }: SourceFile): RouteCall[] {
  const create =
    /\b(create(?:FileRoute|LazyFileRoute|LazyRoute|Route|RootRoute|RootRouteWithContext|Router))\s*(?:<[^()]*>)?\s*\(/g;
  return [...code.matchAll(create)].map(({ 0: text, 1: callee = "", index }) => {
    let open = index + text.length - 1;
    let args = argumentsText(code, open) ?? "";
    const path = withStrings.slice(open + 1, open + 1 + args.length).trim();
    const second = /^\s*\(/.exec(code.slice(open + args.length + 2));
    if (second !== null) {
      open += args.length + 1 + second[0].length;
      args = argumentsText(code, open) ?? "";
    }
    const options = new Map<string, { value: string; index: number }>();
    let at = args.indexOf("{") + 1;
    while (at > 0 && at < args.length) {
      const end = expressionEnd(args, at);
      const entry = /^\s*(?:async\s+)?([\w$]+)\s*(:|\(|$)/.exec(args.slice(at, end));
      if (entry !== null)
        options.set(entry[1]!, {
          // A method and a shorthand count from their name.
          value: args.slice(entry[2] === ":" ? at + entry[0].length : at, end).trim(),
          index: open + 1 + at + entry[0].search(/\S/),
        });
      if (args[end] !== ",") break;
      at = end + 1;
    }
    return { callee, index, path, options };
  });
}

/** Where a file defines a component that it exports, in any form of the export. */
function exportedComponents(code: string): number[] {
  const listed = new Set<string>();
  for (const [, names = "", rest = ""] of code.matchAll(/\bexport\s*\{([^}]*)\}(\s*from\b)?/g))
    if (rest === "")
      for (const name of names.split(",")) listed.add(/^\s*([\w$]*)/.exec(name)?.[1] ?? "");
  for (const [, name = ""] of code.matchAll(/\bexport\s+default\s+([A-Z][\w$]*)/g))
    listed.add(name);
  const defined =
    /(\bexport\s+(?:default\s+)?)?\b(?:(?:async\s+)?function\s*\*?\s+([A-Z][\w$]*)|class\s+([A-Z][\w$]*)\s+extends\s+(?:\w+\.)?(?:Pure)?Component\b|const\s+([A-Z][\w$]*)\s*(?::[^=;]*)?=\s*(?=function\b|(?:async\s*)?(?:<[^()]*>\s*)?\(|[\w$]+\s*=>|(?:\w+\.)?(?:memo|forwardRef|lazy)\b))/g;
  return [...code.matchAll(defined)].flatMap((match) => {
    const name = match[2] ?? match[3] ?? match[4] ?? "";
    if (match[1] === undefined && !listed.has(name)) return [];
    const value = code.slice(match.index + match[0].length);
    if (match[4] !== undefined && /^(?:async\s*)?(?:<[^()]*>\s*)?\(/.test(value)) {
      // `(a + b)` is a value, `(props) => ...` a component.
      const open = value.indexOf("(");
      const after = value.slice(open + (argumentsText(value, open) ?? "").length + 2);
      if (!/^\s*(?::[^=;]+)?=>/.test(after)) return [];
    }
    return name === "Route" ? [] : [match.index];
  });
}

/** Statements that need more than one file, or the shape of a route file. */
function checkProject(
  root: string,
  files: readonly SourceFile[],
  rules: readonly Rule[],
): Finding[] {
  const findings: Finding[] = [];
  const report = (id: string, file: SourceFile | string, index = -1) => {
    const rule = rules.find((entry) => entry.kind === "project" && entry.id === id);
    if (rule === undefined) return;
    if (typeof file === "string") findings.push(found(rule, file, 0));
    else findings.push(found(rule, file.shown, index < 0 ? 0 : lineOf(file.code, index)));
  };
  const some = (pattern: RegExp) => files.some((file) => pattern.test(file.withStrings));
  const apps = files.filter((file) => !file.declaration);
  const usesQuery = apps.some((file) => file.imports.has(QUERY));
  // Any other value than the text "fuzzy" may be "root".
  const rootNotFound = some(/\bnotFoundMode\s*(?::\s*(?!["'`]fuzzy\b)|[,}])/);
  const headRendered = some(/<HeadContent\b/);
  // `router` tells it from the Register of another library.
  const isStart = apps.some((file) => file.imports.has(START));
  const registered =
    some(/\binterface\s+Register\b[^{]*\{[^}]*\brouter\s*\??:/) ||
    (isStart && !files.some((file) => GENERATED.test(file.shown)));
  const routed = apps
    .filter((file) => file.imports.has(ROUTER))
    .map((file) => ({ file, calls: routeCalls(file) }));
  const paths = routed.flatMap(({ calls }) => calls.map(({ path }) => path.slice(1, -1)));
  const heads: string[] = [];

  for (const { file, calls } of routed) {
    const { code } = file;
    // The root route is never split, so its component may be exported.
    if (calls.some(({ callee }) => /^create(?:Lazy)?FileRoute$/.test(callee)))
      for (const index of exportedComponents(code)) report("exported-route-component", file, index);

    for (const { callee, index, path, options } of calls) {
      if (callee === "createRouter") {
        const preload = options.get("defaultPreload");
        const stale = options.get("defaultPreloadStaleTime")?.value;
        const keeps = stale === undefined || /^[1-9]|^Infinity$/.test(stale);
        if (usesQuery && preload !== undefined && preload.value !== "false" && keeps)
          report("preload-hides-cache", file, index);
        if (!registered) report("register-missing", file, index);
        continue;
      }
      const notFound = options.get("notFoundComponent");
      const component = options.get("component")?.value ?? "";
      const elsewhere =
        /^[\w$]+$/.test(component) &&
        !new RegExp(`\\b(?:function|const|class)\\s+${component}\\b`).test(code);
      // Without a component a route shows the routes below it.
      const below = `${path.slice(1, -1).replace(/\/$/, "")}/`;
      const frame = component === "" && paths.some((other) => other.startsWith(below));
      const hides = !callee.startsWith("createRoot") && !/<Outlet\b/.test(code);
      if (notFound !== undefined && !rootNotFound && hides && !elsewhere && !frame)
        report("hidden-not-found", file, notFound.index);

      const head = options.get("head");
      if (head === undefined) continue;
      heads.push(head.value);
      if (!headRendered) report("head-not-rendered", file, head.index);
    }
  }

  const page = join(root, "index.html");
  if (headRendered && existsSync(page)) {
    const html = readFileSync(page, "utf8").replaceAll(/<!--[\s\S]*?-->/g, "");
    // A <title> in the body belongs to an <svg>. A head without a title writes no second one.
    const [top = ""] = html.split(/<\/head|<body/i);
    const written = heads.length === 0 || heads.some((head) => /\btitle\b|^[\w$.]+$/.test(head));
    if (/<title\b/i.test(top) && written) report("static-title", "index.html");
  }
  return findings;
}

function main(): number {
  let options: ReturnType<typeof parseArgs>;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(
      `route-audit: ${error instanceof Error ? error.message : String(error)}\n\n${USAGE}`,
    );
    return 2;
  }
  if (options.help) {
    console.log(USAGE);
    return 0;
  }
  try {
    if (!existsSync(options.root) || !statSync(options.root).isDirectory())
      throw new InputError(`not a folder: ${options.root}`);
    const rules = loadRules(options.rules);
    const all = listFiles(options.root).map((path) => readSource(options.root, path));
    const files = all.filter((file) => !file.declaration);
    if (!files.some((file) => file.imports.has(ROUTER)))
      throw new InputError(`no file under ${options.root} imports ${ROUTER}`);

    const findings = [
      ...files.flatMap((file) => checkFile(file, rules)),
      ...checkProject(options.root, all, rules),
    ];
    findings.sort((a, b) =>
      a.severity === b.severity
        ? a.file.localeCompare(b.file) || a.line - b.line
        : a.severity === "error"
          ? -1
          : 1,
    );

    const errors = findings.filter((finding) => finding.severity === "error").length;
    const warnings = findings.length - errors;
    if (options.json)
      console.log(
        JSON.stringify(
          { root: options.root, files: files.length, errors, warnings, findings },
          null,
          2,
        ),
      );
    else {
      for (const f of findings)
        console.log(
          `${f.line > 0 ? `${f.file}:${f.line}` : f.file}  ${f.severity}  ${f.rule}\n  ${f.message}\n  fix: ${f.fix} (${f.reference})`,
        );
      console.log(`${files.length} files, ${errors} errors, ${warnings} warnings`);
    }
    return errors > 0 || (options.strict && warnings > 0) ? 1 : 0;
  } catch (error) {
    // An error with a code comes from the file system: a file that cannot be read.
    if (error instanceof InputError || (error instanceof Error && "code" in error)) {
      console.error(`route-audit: ${error.message}`);
      return 2;
    }
    throw error;
  }
}

if (import.meta.main) process.exit(main());
