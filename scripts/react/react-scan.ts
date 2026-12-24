#!/usr/bin/env bun
/**
 * Finds React code that the lint does not report but that is removed,
 * legacy or against the defaults of this skill: API removed in React 19,
 * keys made during render, server data fetched in effects, promises made
 * in render for `use`, state copies of props, inline query keys,
 * manual memoization with the compiler on, and directives that do nothing
 * in a client app. It also checks the project's package.json: React 19 or
 * newer, `@types/react` of the same major, React and React DOM on the
 * same range, the compiler pinned, and used by the Vite config or a file
 * it imports, when there is a Vite config at the root.
 *
 *   bun react-scan.ts [paths...] [--root <dir>] [--fail-on error|warning|none]
 *                     [--rules <file>] [--no-project] [--json]
 *
 * paths        files or folders. Default: src/ under the root. Folders
 *              named node_modules, dist, build, coverage, out and folders
 *              that start with a dot are skipped, and so are declaration
 *              files. Files: .ts .tsx .js .jsx .mts .mjs. Rules of scope
 *              `tsx` read .tsx, .jsx, and .js and .mjs files that hold JSX.
 * --root       the project folder: paths count from it, and its package.json
 *              is checked and decides the rules marked `when`. Default: the
 *              current folder for the paths, and for each file the package
 *              that owns it, the nearest package.json above. A package of
 *              several that has no React and does not import it is passed over.
 * --fail-on    the lowest severity that makes the exit code 1. Default:
 *              error (warnings are listed and do not fail).
 * --rules      the rule list. Default: assets/react/scan-rules.json of
 *              this skill.
 * --no-project skip the package.json checks.
 * --json       print one JSON object instead of lines.
 *
 * The scan matches regular expressions in the code: not in comments, in
 * strings or in the text of JSX. It does not run the compiler or the type
 * checker and does not follow a value: a request through a wrapper or a
 * function declared outside the effect, a key or a promise made in a
 * variable, a prop destructured in the body, and the Provider of a context
 * that comes from a package under a name without `Context` are not seen. A
 * file whose brackets it cannot follow gets the warning `unread`. A version
 * behind `catalog:` is read from the workspace around the package. Read each
 * reported line before changing it. Rules of React that the compiler checks
 * are reported by scripts/react/compiler-report.ts and by Oxlint, not here.
 *
 * Exit codes:
 *   0  no finding at or above the --fail-on severity
 *   1  at least one finding at or above it (each is listed)
 *   2  input error (missing path or root, unreadable file, bad rule, bad argument)
 *
 * Needs only Bun. It reads files and changes nothing.
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

import { InputError } from "../architecture/source.ts";
import { ownerOf, workspaceAround } from "../vite/workspace.ts";

const USAGE = `Usage: bun react-scan.ts [paths...] [--root <dir>] [--fail-on error|warning|none] [--rules <file>] [--no-project] [--json]

Lists removed and legacy React API, unstable keys, fetching in effects and
other mistakes the lint does not report, plus version checks of package.json.

Examples:
  bun react-scan.ts                         scan src/ of the current project
  bun react-scan.ts src/features --json     one folder, JSON output
  bun react-scan.ts --fail-on warning       fail on warnings too

Exit codes: 0 nothing at or above --fail-on, 1 findings, 2 input error.`;

type Severity = "warning" | "error";
const RANK: Record<Severity | "none", number> = { warning: 1, error: 2, none: 3 };

interface Rule {
  readonly id: string;
  readonly severity: Severity;
  readonly scope: "all" | "tsx";
  readonly when: "compiler" | "no-rsc" | undefined;
  /** The pattern is looked for only between the brackets of this call. */
  readonly inside: RegExp | undefined;
  readonly pattern: RegExp;
  /** Read against the whole file, with $1 as the pattern caught it. No $1 caught: the finding stays. */
  readonly only: string | undefined;
  readonly unless: string | undefined;
  /** $1 must be a destructured prop of the component around it. */
  readonly prop: boolean;
  /** The match must stand inside a component or a hook. */
  readonly component: boolean;
  /** False: test files and stories are left out. */
  readonly tests: boolean;
  readonly message: string;
  readonly fix: string;
  readonly reference: string;
}

interface Finding {
  readonly file: string;
  readonly line: number;
  readonly severity: Severity;
  readonly rule: string;
  readonly message: string;
  readonly fix: string;
  readonly reference: string;
  readonly text: string;
}

function fail(message: string): never {
  console.error(`react-scan: ${message}`);
  process.exit(2);
}

function parseArgs(argv: readonly string[]) {
  let root: string | undefined;
  let failOn: Severity | "none" = "error";
  let rulesPath = resolve(import.meta.dir, "../../assets/react/scan-rules.json");
  let json = false;
  let project = true;
  const paths: string[] = [];
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] ?? "";
    const value = (): string => {
      const next = argv[index + 1];
      if (next === undefined) fail(`${arg} needs a value`);
      index += 1;
      return next;
    };
    if (arg === "--help" || arg === "-h") {
      console.log(USAGE);
      process.exit(0);
    } else if (arg === "--json") json = true;
    else if (arg === "--no-project") project = false;
    else if (arg === "--root") root = resolve(value());
    else if (arg === "--rules") rulesPath = resolve(value());
    else if (arg === "--fail-on") {
      const level = value();
      if (level !== "error" && level !== "warning" && level !== "none")
        fail(`--fail-on takes error, warning or none, not ${level}`);
      failOn = level;
    } else if (arg.startsWith("-")) fail(`unknown option ${arg}`);
    else paths.push(arg);
  }
  return { givenRoot: root, failOn, rulesPath, json, project, paths };
}

interface RuleFile {
  readonly compilerPackages: readonly string[];
  readonly rscPackages: readonly string[];
  readonly rules: readonly Rule[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function strings(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

function loadRules(path: string): RuleFile {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    fail(`cannot read rules ${path}: ${error instanceof Error ? error.message : String(error)}`);
  }
  const data = isRecord(raw) ? raw : {};
  const list: unknown = data["rules"];
  if (!Array.isArray(list)) fail(`rules file ${path} has no "rules" array`);
  const entries: readonly unknown[] = list;
  const rules = entries.map((entry, position): Rule => {
    if (!isRecord(entry)) fail(`rule ${position} needs id, pattern and message`);
    const { id, severity, scope, when, pattern, inside, only, unless, prop, message } = entry;
    const { fix, reference } = entry;
    if (typeof id !== "string" || typeof pattern !== "string" || typeof message !== "string")
      fail(`rule ${position} needs id, pattern and message`);
    if (severity !== "error" && severity !== "warning")
      fail(`rule ${id}: severity must be error or warning`);
    if (when !== undefined && when !== "compiler" && when !== "no-rsc")
      fail(`rule ${id}: unknown when ${typeof when === "string" ? when : JSON.stringify(when)}`);
    if (scope !== undefined && scope !== "tsx" && scope !== "all")
      fail(`rule ${id}: scope must be tsx or all`);
    let compiled: RegExp;
    let call: RegExp | undefined;
    try {
      compiled = new RegExp(pattern, "gm");
      call = typeof inside === "string" ? new RegExp(inside, "gm") : undefined;
      for (const other of [only, unless])
        if (typeof other === "string") RegExp(other.replaceAll("$1", "x"));
    } catch (error) {
      fail(`rule ${id}: bad pattern (${error instanceof Error ? error.message : String(error)})`);
    }
    return {
      id,
      severity,
      scope: scope === "tsx" ? "tsx" : "all",
      when,
      inside: call,
      pattern: compiled,
      only: typeof only === "string" ? only : undefined,
      unless: typeof unless === "string" ? unless : undefined,
      prop: prop === true,
      component: entry["component"] === true,
      tests: entry["tests"] !== false,
      message,
      fix: typeof fix === "string" ? fix : "",
      reference: typeof reference === "string" ? reference : "",
    };
  });
  return {
    compilerPackages: strings(data["compilerPackages"]),
    rscPackages: strings(data["rscPackages"]),
    rules,
  };
}

const SOURCE = /\.(?:tsx|ts|jsx|js|mts|mjs)$/;
/** Tests, their helpers and stories: a client per test or a mock that clones is right there. */
const NOT_APP =
  /\.(?:test|spec|stories)\.[cm]?[jt]sx?$|(?:^|\/)(?:tests?|e2e|__tests__|__mocks__)\//;
const SKIP_DIRS = new Set(["node_modules", "dist", "build", "coverage", "out"]);

function collect(path: string, out: string[]): void {
  if (!existsSync(path)) fail(`no such file or folder: ${path}`);
  if (statSync(path).isDirectory()) {
    for (const name of readdirSync(path).toSorted()) {
      if (SKIP_DIRS.has(name) || name.startsWith(".")) continue;
      collect(join(path, name), out);
    }
  } else if (SOURCE.test(path) && !/\.d\.m?ts$/.test(path)) {
    out.push(path);
  }
}

interface Source {
  /** The text without comments. */
  readonly code: string;
  /** Also without the inside of strings, templates, regular expressions and JSX text. */
  readonly bare: string;
  readonly hasJsx: boolean;
  /** False when a bracket, a template or an element has no end: the rest was guessed. */
  readonly complete: boolean;
}

const OPERAND =
  /(?:^|[([{,;=:?&|+\-*%~^<>]|(?:^|[^\w$)\]])!|\b(?:return|typeof|case|do|else|in|of|void|yield|await|default|throw))$/;
const REGEX = /\/(?:[^\\/[\n]|\\.|\[(?:[^\\\]\n]|\\.)*\])+\//y;
const TAG = /<([A-Za-z_$][\w$.:-]*)?(?:<[^<>]*(?:<[^<>]*>[^<>]*)*>)?/y;
/** `<T,>`, `<T extends U>`, `<const T>`: the type parameters of an arrow function. */
const TYPE_PARAMETERS = /<(?:const\s+[\w$]+|[\w$]+\s*(?:,|=|extends\s+[^\s=]))/y;

function hide(from: number, to: number, out: string[]): void {
  for (let index = from; index < to; index += 1) if (out[index] !== "\n") out[index] = " ";
}

/** Separates code from text. Every offset and line break stays. */
function readSource(text: string, mayHoldJsx: boolean): Source {
  const code = text.split("");
  const bare = text.split("");
  let at = 0;
  /** The offset after the last character that is code. */
  let last = 0;
  let hasJsx = false;
  let complete = true;

  const match = (pattern: RegExp): RegExpExecArray | null => {
    pattern.lastIndex = at;
    return pattern.exec(text);
  };
  const expectsOperand = () => {
    const before = text.slice(Math.max(0, last - 12), last);
    return OPERAND.test(before) && !/(?:\+\+|--)$/.test(before);
  };
  const comment = (): boolean => {
    const line = text.startsWith("//", at);
    if (!line && !text.startsWith("/*", at)) return false;
    const close = text.indexOf(line ? "\n" : "*/", at + 2);
    if (close === -1 && !line) return false;
    const end = close === -1 ? text.length : line ? close : close + 2;
    hide(at, end, code);
    hide(at, end, bare);
    at = end;
    return true;
  };
  const string = (quote: string, escapes: boolean) => {
    const start = at + 1;
    for (at = start; at < text.length && text[at] !== quote; at += 1) {
      if (escapes && text[at] === "\\") at += 1;
      else if (escapes && text[at] === "\n") break;
    }
    hide(start, Math.min(at, text.length), bare);
    if (text[at] === quote) at += 1;
    last = at;
  };
  /** From the character after `{` to the one after its `}`. */
  const braces = () => {
    last = at;
    codeUntilBrace();
    if (text[at] === "}") at += 1;
    else complete = false;
    last = at;
  };
  const template = () => {
    at += 1;
    while (at < text.length && text[at] !== "`") {
      if (text.startsWith("${", at)) {
        at += 2;
        braces();
        continue;
      }
      const length = text[at] === "\\" ? 2 : 1;
      hide(at, Math.min(at + length, text.length), bare);
      at += length;
    }
    if (at >= text.length) complete = false;
    at += 1;
    last = at;
  };
  /** Reads an element from its `<`, with its children. */
  const element = (): boolean => {
    const tag = match(TAG);
    if (tag === null || match(TYPE_PARAMETERS) !== null) return false;
    const name = tag[1] ?? "";
    const next = at + tag[0].length;
    // `<T>(x: T) => T` is a type, not an element without an end.
    if (text[next] === ">" && !text.includes(`</${name}`, next)) return false;
    if (name === "" && text[next] !== ">") return false;
    hasJsx = true;
    at = next;
    while (at < text.length && text[at] !== ">") {
      const char = text[at] ?? "";
      if (char === "{") {
        at += 1;
        braces();
      } else if (char === '"' || char === "'") string(char, false);
      else if (text.startsWith("/>", at)) {
        at += 2;
        last = at;
        return true;
      } else if (!comment()) at += 1;
    }
    at += 1;
    while (at < text.length && !text.startsWith("</", at)) {
      if (text[at] === "{") {
        at += 1;
        braces();
      } else if (text[at] !== "<" || !element()) {
        hide(at, at + 1, bare);
        at += 1;
      }
    }
    const end = text.indexOf(">", at);
    if (end === -1) complete = false;
    at = end === -1 ? text.length : end + 1;
    last = at;
    return true;
  };
  /** Stops at a `}` that was not opened here, or at the end. */
  function codeUntilBrace(): void {
    let depth = 0;
    while (at < text.length) {
      const char = text[at] ?? "";
      if (/\s/.test(char)) {
        at += 1;
        continue;
      }
      if (char === "/") {
        if (comment()) continue;
        const regex = expectsOperand() ? match(REGEX) : null;
        if (regex !== null) {
          hide(at + 1, at + regex[0].length - 1, bare);
          at += regex[0].length;
          last = at;
          continue;
        }
      } else if (char === '"' || char === "'") {
        string(char, true);
        continue;
      } else if (char === "`") {
        template();
        continue;
      } else if (char === "<" && mayHoldJsx && expectsOperand() && element()) continue;
      else if (char === "{") depth += 1;
      else if (char === "}") {
        if (depth === 0) return;
        depth -= 1;
      }
      at += 1;
      last = at;
    }
    if (depth > 0) complete = false;
  }

  codeUntilBrace();
  if (at < text.length) complete = false;
  return { code: code.join(""), bare: bare.join(""), hasJsx, complete };
}

/** The offset of the bracket that closes the one at `open`, or the end of the text. */
function closeOf(bare: string, open: number): number {
  let depth = 0;
  for (let index = open; index < bare.length; index += 1) {
    if ("([{".includes(bare[index] ?? "")) depth += 1;
    else if (")]}".includes(bare[index] ?? "")) {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return bare.length;
}

/** Whether an offset is in a component or a hook, but not in a function they run once. */
function isInComponent(bare: string, offset: number): boolean {
  const head =
    /\b(?:function\s+|(?:const|let)\s+)(?:[A-Z]|use[A-Z])[\w$]*(?=\s*(?:<[^()]*>\s*)?\(|\s*(?::[^=;]*)?=\s*(?:[\w$.]+\s*(?:<[^()]*>)?\(\s*)?(?:async\s*)?(?:function\b|\(|[\w$]+\s*=>))/g;
  for (const match of bare.matchAll(head)) {
    if (match.index > offset) break;
    // The body is the first brace after the parameters; a function without one has none.
    const parameters = bare.indexOf("(", match.index);
    const after = closeOf(bare, parameters) + 1;
    const body = /^\s*(?::[^={;]*)?(?:=>\s*)?[({]/.exec(bare.slice(after, after + 400));
    if (body === null) continue;
    const start = after + body[0].length - 1;
    if (offset < start || offset > closeOf(bare, start)) continue;
    return !/\.current\s*(?:\?\?)?=\s*$|\b(?:useState|useRef)\s*(?:<[^()]*>)?\(\s*(?:\(\s*\)\s*=>\s*)?(?:\{\s*return\s*)?$/.test(
      bare.slice(start, offset),
    );
  }
  return false;
}

/** Whether a component keeps the state made at `start` in step with the prop: a setter or a comparison. */
function isKeptInStep(bare: string, start: number, end: number, prop: string): boolean {
  const names = /\[\s*([\w$]+)\s*,\s*([\w$]+)\s*\]\s*=\s*(?:[\w$]+\s*\.\s*)?$/.exec(
    bare.slice(Math.max(0, start - 200), start),
  );
  if (names === null) return false;
  const [value = "", setter = "", from = ""] = [...names.slice(1), prop].map((name) =>
    name.replaceAll("$", "\\$"),
  );
  const after = bare.slice(start, end);
  const isCompared = new RegExp(
    `(?<![\\w$.])(?:${value}\\s*[!=]==?\\s*${from}|${from}\\s*[!=]==?\\s*${value})(?![\\w$])`,
  );
  if (isCompared.test(after)) return true;
  const isPassed = new RegExp(`(?<![\\w$.])${from}(?![\\w$])`);
  return [...after.matchAll(new RegExp(`(?<![\\w$.])${setter}\\s*\\(`, "g"))].some((match) => {
    const open = match.index + match[0].length - 1;
    return isPassed.test(after.slice(open, closeOf(after, open)));
  });
}

interface Component {
  readonly start: number;
  readonly end: number;
  /** The local names of the destructured props, without initialX and defaultX. */
  readonly props: ReadonlySet<string>;
}

/** The components that destructure their props in the parameter list. */
function componentsIn(bare: string): Component[] {
  const components: Component[] = [];
  for (const head of bare.matchAll(/\b(?:function|const)\s+[A-Z][\w$]*[^;{}]*?\(\s*\{/g)) {
    const brace = head.index + head[0].length - 1;
    const close = closeOf(bare, bare.lastIndexOf("(", brace));
    const body = /^\)\s*(?::[^={]*)?(?:=>\s*)?\{/.exec(bare.slice(close, close + 400));
    if (body === null) continue;
    const list = bare.slice(brace + 1, closeOf(bare, brace));
    const props = [...list.matchAll(/(?:^|,)\s*([\w$]+)\s*(?::\s*([\w$]+)\s*)?(?=[=,]|$)/g)]
      .filter((prop) => !prop.slice(1).some((name) => /^(?:initial|default)/.test(name ?? "")))
      .map((prop) => prop[2] ?? prop[1] ?? "");
    const start = close + body[0].length - 1;
    components.push({ start, end: closeOf(bare, start), props: new Set(props) });
  }
  return components;
}

function readFile(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    return fail(`cannot read ${path}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function lineOf(starts: readonly number[], offset: number): number {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    const start = starts[middle];
    if (start !== undefined && start <= offset) low = middle;
    else high = middle - 1;
  }
  return low + 1;
}

interface Manifest {
  readonly dependencies: Record<string, string> | undefined;
  readonly devDependencies: Record<string, string> | undefined;
  readonly peerDependencies: Record<string, string> | undefined;
}

/** The entries of a dependency field whose version is a string. */
function dependencyField(value: unknown): Record<string, string> | undefined {
  if (!isRecord(value)) return undefined;
  return Object.fromEntries(
    Object.entries(value).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string",
    ),
  );
}

function readManifest(root: string): Manifest | undefined {
  const path = join(root, "package.json");
  if (!existsSync(path)) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    fail(`cannot parse ${path}: ${error instanceof Error ? error.message : String(error)}`);
  }
  const data = isRecord(parsed) ? parsed : {};
  return {
    dependencies: dependencyField(data["dependencies"]),
    devDependencies: dependencyField(data["devDependencies"]),
    peerDependencies: dependencyField(data["peerDependencies"]),
  };
}

/** A version as written, without an alias (`npm:react@19.3.1`). */
const withoutAlias = (range: string): string => range.replace(/^npm:(?:@[^/]+\/)?[^@]+@/, "");

/** The version of an installed package, looked up as an import would. */
function installed(root: string, name: string): string | undefined {
  const path = join(root, "node_modules", name, "package.json");
  if (!existsSync(path)) return root === dirname(root) ? undefined : installed(dirname(root), name);
  const version = /"version"\s*:\s*"([^"]+)"/.exec(readFile(path));
  return version?.[1];
}

/** The newest major of each alternative of a range; Infinity when it has no upper end. */
function majors(range: string): number[] {
  return range.split("||").flatMap((part) => {
    const below = /<(=?)\s*v?(\d+)([.\dx*]*)/.exec(part);
    if (below !== null) {
      const whole = below[1] === "" && !/[1-9]/.test(below[3] ?? "");
      return [Number(below[2]) - (whole ? 1 : 0)];
    }
    if (/^\s*(?:>|\*|x\b|latest\b)/.test(part)) return [Infinity];
    const last = part.trim().split(/\s+/).at(-1) ?? "";
    const number = /^[\^~=v]*(\d+)(?:$|[.\-+])/.exec(last);
    return number === null ? [] : [Number(number[1])];
  });
}

const CONFIG_FILE = /\.[cm]?[jt]s$/;

/** The code of the Vite config and of the files it imports by a relative path. */
function viteConfig(root: string): Source[] {
  const names = readdirSync(root).filter((name) => /^vite\.config\.[cm]?[jt]s$/.test(name));
  const waiting = names.map((name) => join(root, name));
  const seen = new Set<string>();
  const sources: Source[] = [];
  for (let path = waiting.pop(); path !== undefined; path = waiting.pop()) {
    if (seen.has(path)) continue;
    seen.add(path);
    const source = readSource(readFile(path), false);
    sources.push(source);
    for (const found of source.code.matchAll(
      /\b(?:from|import|require\s*\()\s*["'](\.[^"']*)["']/g,
    )) {
      const base = resolve(dirname(path), found[1] ?? "");
      const stem = base.replace(CONFIG_FILE, "");
      const file = [base, ...["ts", "js", "mts", "mjs"].map((end) => `${stem}.${end}`)]
        .concat(join(base, "index.ts"), join(base, "index.js"))
        .find((candidate) => CONFIG_FILE.test(candidate) && existsSync(candidate));
      if (file !== undefined) waiting.push(file);
    }
  }
  return sources;
}

/** Whether the code calls the preset or names the plugin in a string; an import alone does nothing. */
function usesCompilerIn({ code }: Source): boolean {
  const plugin = /\bimport\s+([\w$]+)\s+from\s*["']babel-plugin-react-compiler["']/.exec(code);
  const rest = code.replace(/\bimport\b[^;"']*from\s*["'][^"']*["']/g, "");
  return (
    /\breactCompilerPreset\s*\(|["']babel-plugin-react-compiler["']/.test(rest) ||
    (plugin?.[1] !== undefined &&
      new RegExp(`(?<![\\w$])${plugin[1].replaceAll("$", "\\$")}(?![\\w$])`).test(rest))
  );
}

function projectFindings({ folder, all, usesCompiler }: Project, base: string): Finding[] {
  const findings: Finding[] = [];
  const add = (severity: Severity, rule: string, message: string, fix: string, reference: string) =>
    findings.push({
      file: relative(base, join(folder, "package.json")),
      line: 0,
      severity,
      rule,
      message,
      fix,
      reference,
      text: "",
    });

  const react = all["react"];
  if (react === undefined) {
    add(
      "warning",
      "no-react",
      "react is not a dependency of this package",
      "Run the scan in the package that renders the UI (--root)",
      "references/react/overview.md",
    );
    return findings;
  }
  // A tag or a path says no version: the installed package does.
  const versionOf = (name: string): string | undefined => {
    const range = all[name] === undefined ? undefined : withoutAlias(all[name]);
    return range === undefined || majors(range).length > 0 ? range : installed(folder, name);
  };
  const reactRange = versionOf("react");
  const reactMajors = reactRange === undefined ? [] : majors(reactRange);
  if (reactMajors.length === 0) {
    add(
      "warning",
      "react-unread",
      `the version of react is not checked: "${react}" names none and react is not installed`,
      "Install the packages and scan again",
      "references/react/overview.md",
    );
  } else if (Math.max(...reactMajors) < 19) {
    add(
      "error",
      "react-major",
      `react ${reactRange} is older than 19; the rules of this topic are written for 19.3`,
      "Upgrade react and react-dom together",
      "references/react/overview.md",
    );
  }
  const dom = versionOf("react-dom");
  if (
    dom !== undefined &&
    reactRange !== undefined &&
    dom.replace(/^[\^~]/, "") !== reactRange.replace(/^[\^~]/, "")
  ) {
    add(
      "warning",
      "react-dom-range",
      `react ${reactRange} and react-dom ${dom} differ; they are released together`,
      "Give both the same version",
      "references/react/overview.md",
    );
  }
  const types = versionOf("@types/react");
  const typeMajors = types === undefined ? [] : majors(types);
  const open = [...reactMajors, ...typeMajors].includes(Infinity);
  if (
    reactMajors.length > 0 &&
    typeMajors.length > 0 &&
    !open &&
    !typeMajors.some((item) => reactMajors.includes(item))
  ) {
    add(
      "error",
      "types-major",
      `@types/react ${types} does not match react ${reactRange}`,
      "Install @types/react of the same major",
      "references/react/components.md",
    );
  }
  if (usesCompiler) {
    const compiler = all["babel-plugin-react-compiler"] ?? "";
    if (!/^\d+\.\d+\.\d+$/.test(compiler)) {
      add(
        "warning",
        "compiler-pin",
        `babel-plugin-react-compiler ${compiler} is not an exact version here; a new version can change the output`,
        "bun add -d -E babel-plugin-react-compiler",
        "references/react/compiler.md",
      );
    }
    const configs = viteConfig(folder);
    if (configs.length > 0 && !configs.some(usesCompilerIn)) {
      add(
        "warning",
        "compiler-wiring",
        "babel-plugin-react-compiler is installed, but neither the Vite config nor a file it imports by path uses it (a package it imports is not read)",
        "Copy templates/react/react-plugins.ts",
        "references/react/compiler.md",
      );
    }
  }
  return findings;
}

/** What the package.json of a file decides. */
interface Project {
  readonly folder: string;
  readonly hasManifest: boolean;
  readonly all: Record<string, string>;
  readonly usesCompiler: boolean;
  readonly usesRsc: boolean;
  /** A library with React as a peer keeps the directives for the bundler of its user. */
  readonly isLibrary: boolean;
}

function readProject(folder: string, rules: RuleFile): Project {
  const manifest = readManifest(folder);
  const workspace = manifest === undefined ? undefined : workspaceAround(folder);
  const written = {
    ...manifest?.peerDependencies,
    ...manifest?.devDependencies,
    ...manifest?.dependencies,
  };
  const all = Object.fromEntries(
    Object.entries(written).map(([name, range]) => [
      name,
      workspace?.rangeOf(name, range) ?? range,
    ]),
  );
  return {
    folder,
    hasManifest: manifest !== undefined,
    all,
    usesCompiler: rules.compilerPackages.some((name) => name in all),
    usesRsc: rules.rscPackages.some((name) => name in all),
    isLibrary: manifest?.peerDependencies?.["react"] !== undefined,
  };
}

const { givenRoot, failOn, rulesPath, json, project, paths } = parseArgs(process.argv.slice(2));
const root = givenRoot ?? process.cwd();
const ruleFile = loadRules(rulesPath);
if (!existsSync(root) || !statSync(root).isDirectory()) fail(`no such folder: ${root}`);

const files: string[] = [];
const targets = paths.length > 0 ? paths.map((path) => resolve(root, path)) : [join(root, "src")];
try {
  for (const target of targets) collect(target, files);
} catch (error) {
  fail(`cannot list the files: ${error instanceof Error ? error.message : String(error)}`);
}
if (files.length === 0) fail("no source files found");

/** The project of each file. The files of a folder have the same one. */
const projects = new Map<string, Project>();
const folders = new Map<string, Project>();
try {
  for (const folder of new Set(files.map((file) => dirname(file)))) {
    const owner = givenRoot ?? ownerOf(folder) ?? root;
    const found = projects.get(owner) ?? readProject(owner, ruleFile);
    projects.set(owner, found);
    folders.set(folder, found);
  }
} catch (error) {
  if (error instanceof InputError) fail(error.message);
  throw error;
}
const projectOf = (file: string): Project =>
  folders.get(dirname(file)) ?? readProject(root, ruleFile);

/** Whether a file of a package imports React, which the package then has to name. */
const importsReact = (owner: Project): boolean =>
  files.some(
    (file) =>
      projectOf(file) === owner &&
      /\b(?:from|import)\s*["']react(?:-dom)?(?:\/[^"']*)?["']/.test(
        readSource(readFile(file), !/\.m?ts$/.test(file)).code,
      ),
  );

const findings: Finding[] = [];
for (const owner of project ? projects.values() : [])
  if (
    owner.hasManifest &&
    (projects.size === 1 || owner.all["react"] !== undefined || importsReact(owner))
  )
    findings.push(...projectFindings(owner, root));
if (project && [...projects.values()].some(({ hasManifest }) => !hasManifest))
  findings.push({
    file: "package.json",
    line: 0,
    severity: "warning",
    rule: "no-package",
    message: `no package.json in ${root}: versions and the rules for the compiler are not checked`,
    fix: "Name the project folder with --root",
    reference: "references/react/overview.md",
    text: "",
  });

function startOf(match: RegExpExecArray): number {
  return match.index + (match[0].length - match[0].trimStart().length);
}

/** The offsets of what a rule finds in the code of a file. */
function offsets(rule: Rule, { code, bare }: Source, components: () => Component[]): number[] {
  const isCode = (offset: number) => /\S/.test(bare[offset] ?? "");
  if (rule.inside !== undefined) {
    return [...code.matchAll(rule.inside)].map(startOf).filter((start) => {
      const open = isCode(start) ? bare.indexOf("(", start) : -1;
      if (open === -1) return false;
      const end = closeOf(bare, open);
      return [...code.slice(open, end).matchAll(rule.pattern)].some((match) =>
        isCode(open + startOf(match)),
      );
    });
  }
  const holds = (pattern: string, name: string) =>
    new RegExp(pattern.replaceAll("$1", () => name.replaceAll("$", "\\$"))).test(code);
  return [...code.matchAll(rule.pattern)]
    .filter((match) => {
      const start = startOf(match);
      const name = match[1];
      if (!isCode(start) || (rule.component && !isInComponent(bare, start))) return false;
      if (name === undefined) return true;
      if (rule.only !== undefined && !holds(rule.only, name)) return false;
      if (rule.unless !== undefined && holds(rule.unless, name)) return false;
      const around = rule.prop
        ? components().findLast((item) => item.start < start && item.end > start)
        : undefined;
      return (
        !rule.prop ||
        (around?.props.has(name) === true && !isKeptInStep(bare, start, around.end, name))
      );
    })
    .map(startOf);
}

for (const file of files) {
  const original = readFile(file);
  const source = readSource(original, !/\.m?ts$/.test(file));
  const lines = original.split("\n");
  const starts = [0];
  for (let index = 0; index < original.length; index += 1)
    if (original[index] === "\n") starts.push(index + 1);
  const isComponentFile = /\.[jt]sx$/.test(file) || source.hasJsx;
  const shown = relative(root, file) || file;
  const { usesCompiler, usesRsc, isLibrary } = projectOf(file);
  let found: Component[] | undefined;
  const components = () => (found ??= componentsIn(source.bare));
  if (!source.complete)
    findings.push({
      file: shown,
      line: 1,
      severity: "warning",
      rule: "unread",
      message:
        "The end of a bracket, a template or an element was not found: findings can be missing",
      fix: "Read this file yourself; check that it compiles",
      reference: "references/react/overview.md",
      text: "",
    });
  const seen = new Set<string>();
  for (const rule of ruleFile.rules) {
    if (rule.scope === "tsx" && !isComponentFile) continue;
    if (!rule.tests && NOT_APP.test(shown.replaceAll("\\", "/"))) continue;
    if (rule.when === "compiler" && !usesCompiler) continue;
    if (rule.when === "no-rsc" && (usesRsc || isLibrary)) continue;
    for (const offset of offsets(rule, source, components)) {
      const line = lineOf(starts, offset);
      if (seen.has(`${rule.id}:${line}`)) continue;
      seen.add(`${rule.id}:${line}`);
      findings.push({
        file: shown,
        line,
        severity: rule.severity,
        rule: rule.id,
        message: rule.message,
        fix: rule.fix,
        reference: rule.reference,
        text: (lines[line - 1] ?? "").trim().slice(0, 160),
      });
    }
  }
}

findings.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);

// A set of generated components has the directive in every file: one habit, one finding.
const isDirective = (finding: Finding): boolean => finding.rule === "use-client-directive";
const first = findings.findIndex(isDirective);
const directives = findings.filter(isDirective).length;
const shownFindings = findings.flatMap((finding, index) => {
  if (!isDirective(finding) || directives === 1) return [finding];
  if (index !== first) return [];
  return [{ ...finding, message: `${finding.message} (${directives} places, this is the first)` }];
});

const counts = {
  error: shownFindings.filter((finding) => finding.severity === "error").length,
  warning: shownFindings.filter((finding) => finding.severity === "warning").length,
};
const failing = shownFindings.some((finding) => RANK[finding.severity] >= RANK[failOn]);

if (json) {
  console.log(
    JSON.stringify(
      {
        root,
        files: files.length,
        packages: [...projects.keys()].map((folder) => relative(root, folder) || "."),
        compiler: [...projects.values()].some(({ usesCompiler }) => usesCompiler),
        serverComponents: [...projects.values()].some(({ usesRsc }) => usesRsc),
        counts,
        findings: shownFindings,
      },
      null,
      2,
    ),
  );
} else {
  for (const finding of shownFindings) {
    const where = finding.line === 0 ? finding.file : `${finding.file}:${finding.line}`;
    console.log(`${where} ${finding.severity} ${finding.rule}: ${finding.message}`);
    if (finding.text !== "") console.log(`    ${finding.text}`);
    console.log(`    fix: ${finding.fix} (${finding.reference})`);
  }
  console.error(
    `react-scan: ${files.length} files, ${counts.error} errors, ${counts.warning} warnings`,
  );
}
process.exit(failing ? 1 : 0);
