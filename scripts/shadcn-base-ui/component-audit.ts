#!/usr/bin/env bun
/**
 * Checks a component library built the shadcn way on Base UI against the
 * rules of this topic: no Radix and no utility-class framework, no code
 * left over from the shadcn CLI, popups assembled with their portal and
 * positioner, dialogs with a title, links not rendered through a button,
 * component styles over tokens, and the package list.
 *
 *   bun component-audit.ts [paths...] [--root <dir>] [--fail-on error|warning|none]
 *                          [--rules <file>] [--skip <rule>]... [--migrate] [--json]
 *
 * paths      files or folders. Default: src/ under the root. Folders named
 *            node_modules, dist, build, coverage, out and folders that
 *            start with a dot are skipped. Files: .ts .tsx .js .jsx .css.
 * --root     the project folder. Its package.json and components.json are
 *            checked. Default: the current folder for src/, and for the
 *            packages the nearest package.json above the files, so that a
 *            path from a workspace root is judged by its own package.
 * --fail-on  the lowest severity that makes the exit code 1. Default: error.
 * --rules    the rule list. Default: assets/shadcn-base-ui/audit-rules.json
 *            of this skill.
 * --skip     a rule to leave out, repeatable, for a project that chose otherwise; an
 *            unknown rule is an input error. stderr and `skipped` in the JSON name
 *            what was left out. A project on Base UI with a utility framework skips
 *            utility-classes, utility-class-helper, utility-package, animation-utility,
 *            cli-cn and css-framework-at-rule.
 * --migrate  judge a library without Base UI all the same: one that is about to move.
 * --json     print one JSON object instead of lines.
 *
 * A finding is accepted on purpose with a comment on the line itself or,
 * alone, on the line above: `component-audit-ignore <rule-id>: <reason>`. The reason
 * is required; a marker without one, or the bare word alone on its line, is itself an error
 * (`ignore-without-reason`) and silences nothing. After a brace of the code a comment is
 * not alone; the pair around a comment in JSX is no code. A marker that silences no
 * finding on its line or the next is an error too (`ignore-unused`), unless --skip leaves
 * its rule out: the exception it records no longer applies.
 *
 * The audit matches regular expressions after blanking comments and JSX text,
 * and it reads the JSX of one file. It does not run the type checker or render
 * anything. Limits: a popup whose root is not in the same JSX only needs its
 * portal, positioner and title somewhere in the file; when an unknown
 * component stands around it, a missing part is a warning; utility classes
 * are seen in `className` and in cn, clsx, cx, cva and twMerge calls, two or
 * more together, not in a variable. Read each finding before changing code.
 * A link rendered through a component counts when the scanned code defines
 * that component with a Base UI button, or lets it spread its props on such a
 * component. One whose definition was not read, or shows no Base UI button, is
 * a warning that asks you to look at the rendered element. One built with
 * useRender keeps the role of the link. A rule about utility classes is
 * reported once per file, with its lines. Where neither
 * the package.json nor the code names @base-ui/react, the audit judges nothing and
 * exits 2: the rules are not for a library built on something else. An alias in the
 * package.json (`npm:@base-ui/react@<range>`) counts, but imports under its name are not
 * followed: such a component is one whose definition was not read. With --migrate
 * it prints the findings, and stderr still says so.
 * Without a package.json in the root, or above the files, the packages are not
 * checked, which it says on stderr and as `packagesChecked` in the JSON.
 *
 * Exit codes:
 *   0  no finding at or above the --fail-on severity
 *   1  at least one finding at or above it (each is listed)
 *   2  input error (missing path, no .ts, .tsx, .js, .jsx, .mts, .mjs or
 *      .css file under the paths, unreadable rule file, bad argument, unknown rule),
 *      or no use of Base UI and no --migrate
 *
 * Needs only Bun. It reads files and changes nothing.
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

import { InputError, isRecord, skippedRules, tellSkipped } from "../architecture/source.ts";
import { ownerOf } from "../vite/workspace.ts";

const USAGE = `Usage: bun component-audit.ts [paths...] [--root <dir>] [--fail-on error|warning|none] [--rules <file>] [--skip <rule>]... [--migrate] [--json]

Checks components built on Base UI with CSS Modules against the rules of
the topic shadcn-base-ui: no Radix, no utility classes, no CLI leftovers,
popups with portal and positioner, dialogs with a title, tokens in styles.

Examples:
  bun component-audit.ts                       audit src/ of the current project
  bun component-audit.ts src/components --json one folder, JSON output
  bun component-audit.ts --fail-on warning     fail on warnings too
  bun component-audit.ts --migrate             a library that is about to move to Base UI
  bun component-audit.ts --skip utility-classes --skip utility-class-helper \\
    --skip utility-package --skip animation-utility --skip cli-cn \\
    --skip css-framework-at-rule               Base UI with a utility framework

--skip leaves a rule out; stderr names what was left out.

Exit codes: 0 nothing at or above --fail-on, 1 findings, 2 input error, or a
library without Base UI, without --migrate.`;

// --- Reading a file. style-hooks-check.ts and upgrade-check.ts import this part.
//
// It tells code from comments, strings and JSX text and lists the JSX elements;
// every offset stays the one of the source. It is not a parser of the language:
// a `<` that does not lead to a complete element (a type parameter, a
// comparison) is read as an operator.

export interface Span {
  readonly from: number;
  readonly to: number;
}

export interface JsxElement {
  /** `Dialog.Popup`, `a`, or "" for a fragment. */
  readonly name: string;
  readonly from: number;
  readonly parent: JsxElement | undefined;
  /** The attribute of the parent that holds the element, undefined for a child. */
  readonly inAttribute: string | undefined;
  /** Attribute name to its value; a spread has the name "...". */
  readonly attributes: Map<string, Span>;
  /** True when a child is an expression: `{children}`, `{items.map(...)}`. */
  dynamic: boolean;
}

export interface Source {
  /** The source without comments and JSX text. */
  readonly text: string;
  /** The same with the inside of strings and regular expressions blanked too. */
  readonly code: string;
  /** The inside of every string and every chunk of a template. */
  readonly strings: readonly Span[];
  readonly elements: readonly JsxElement[];
}

interface Blank extends Span {
  /** False for a comment or JSX text, which no rule reads. */
  readonly string: boolean;
}

function fill(source: string, blanks: readonly Span[]): string {
  let out = "";
  let at = 0;
  for (const { from, to } of blanks) {
    out += source.slice(at, from) + source.slice(from, to).replace(/[^\n]/g, " ");
    at = to;
  }
  return out + source.slice(at);
}

const BEFORE_EXPRESSION = /^(return|case|default|typeof|in|of|else|do|yield|await|throw|void)$/;
const TYPE_PARAMETER = /<\s*(const\s+)?\w+\s*(,|extends\b)/y;

/** Reads a TypeScript or JavaScript file; `jsx` is false for .ts, where `<T>` is a type. */
export function readCode(source: string, jsx: boolean): Source {
  const blanks: Blank[] = [];
  const strings: Span[] = [];
  const elements: JsxElement[] = [];
  const notElements = new Set<number>();
  let at = 0;

  const take = (pattern: RegExp): string => {
    pattern.lastIndex = at;
    const found = pattern.exec(source)?.[0] ?? "";
    at += found.length;
    return found;
  };
  const skipComment = (): boolean => {
    if (source[at] !== "/" || (source[at + 1] !== "/" && source[at + 1] !== "*")) return false;
    const line = source[at + 1] === "/";
    const close = source.indexOf(line ? "\n" : "*/", at + 2);
    const to = close === -1 ? source.length : line ? close : close + 2;
    blanks.push({ from: at, to, string: false });
    at = to;
    return true;
  };
  const skipSpace = (): void => {
    do take(/\s*/y);
    while (skipComment());
  };
  const addString = (from: number, to: number): void => {
    strings.push({ from, to });
    blanks.push({ from, to, string: true });
  };
  // A string in an attribute has no escapes and may run over lines.
  const readString = (attribute: boolean): void => {
    const quote = source.charAt(at);
    const from = at + 1;
    at = from;
    if (attribute) take(quote === '"' ? /[^"]*/y : /[^']*/y);
    else take(quote === '"' ? /(?:\\[\s\S]|[^"\\\n])*/y : /(?:\\[\s\S]|[^'\\\n])*/y);
    addString(from, at);
    if (source[at] === quote) at += 1;
  };
  const readTemplate = (parent: JsxElement | undefined, attribute: string | undefined): void => {
    at += 1;
    let from = at;
    while (at < source.length && source[at] !== "`") {
      if (source.startsWith("${", at)) {
        addString(from, at);
        at += 2;
        readExpression(true, parent, attribute);
        from = at;
      } else at += source[at] === "\\" ? 2 : 1;
    }
    at = Math.min(at, source.length);
    addString(from, at);
    at += 1;
  };

  /** Reads code to the end, or past the `}` that closes it. False when that is missing. */
  function readExpression(
    closed: boolean,
    parent: JsxElement | undefined,
    attribute: string | undefined,
  ): boolean {
    let depth = 0;
    // After a value `/` divides and `<` compares; elsewhere they start an expression.
    let afterValue = false;
    while (at < source.length) {
      skipSpace();
      const char = source[at] ?? "";
      if (char === '"' || char === "'") {
        readString(false);
        afterValue = true;
      } else if (char === "`") {
        readTemplate(parent, attribute);
        afterValue = true;
      } else if (/[\w$]/.test(char)) {
        afterValue = !BEFORE_EXPRESSION.test(take(/[\w$]+/y));
      } else if (char === "/" && !afterValue) {
        const from = at + 1;
        const body = take(/\/(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\[\n])+\//y);
        if (body === "") at += 1;
        else blanks.push({ from, to: at - 1, string: true });
        afterValue = true;
      } else if (char === "<" && !afterValue && readElement(parent, attribute)) {
        afterValue = true;
      } else {
        at += 1;
        if (char === "}" && closed && depth === 0) return true;
        if (char === "{") depth += 1;
        if (char === "}") depth -= 1;
        afterValue = char === ")" || char === "]";
      }
    }
    return !closed;
  }

  /** Reads one element, or leaves everything as it was when it is none. */
  function readElement(parent: JsxElement | undefined, attribute: string | undefined): boolean {
    TYPE_PARAMETER.lastIndex = at;
    if (!jsx || notElements.has(at) || TYPE_PARAMETER.test(source)) return false;
    const start = at;
    const [blanked, quoted, found] = [blanks.length, strings.length, elements.length];
    if (readTag(parent, attribute)) return true;
    at = start;
    blanks.length = blanked;
    strings.length = quoted;
    elements.length = found;
    notElements.add(at);
    return false;
  }

  function readTag(parent: JsxElement | undefined, inAttribute: string | undefined): boolean {
    const from = at;
    at += 1;
    const name = take(/[\w$.:-]*/y);
    const attributes = new Map<string, Span>();
    const element: JsxElement = { name, from, parent, inAttribute, attributes, dynamic: false };
    elements.push(element);
    // Type arguments: <Select.Root<Plan> ...>
    take(/<(?:=>|[^<>]|<(?:=>|[^<>])*>)*>/y);
    for (;;) {
      skipSpace();
      if (take(/\/\s*>/y) !== "") return name !== "";
      if (take(/>/y) !== "") return readChildren(element);
      const start = at;
      if (source[at] === "{") {
        at += 1;
        if (!readExpression(true, element, "...")) return false;
        attributes.set("...", { from: start, to: at });
        continue;
      }
      const key = take(/[\w$:-]+/y);
      if (key === "" || name === "") return false;
      skipSpace();
      if (take(/=/y) !== "") {
        skipSpace();
        if (source[at] === '"' || source[at] === "'") readString(true);
        else if (source[at] === "{") {
          at += 1;
          if (!readExpression(true, element, key)) return false;
        } else if (source[at] !== "<" || !readElement(element, key)) return false;
      }
      attributes.set(key, { from: start, to: at });
    }
  }

  function readChildren(element: JsxElement): boolean {
    while (at < source.length) {
      const from = at;
      if (take(/[^<{]+/y) !== "") blanks.push({ from, to: at, string: false });
      if (source.startsWith("</", at)) {
        at += 2;
        skipSpace();
        const name = take(/[\w$.:-]*/y);
        skipSpace();
        return take(/>/y) !== "" && name === element.name;
      }
      if (source[at] === "{") {
        at += 1;
        skipSpace();
        if (source[at] !== "}") element.dynamic = true;
        if (!readExpression(true, element, undefined)) return false;
      } else if (!readElement(element, undefined)) return false;
    }
    return false;
  }

  readExpression(false, undefined, undefined);
  return {
    text: fill(
      source,
      blanks.filter((blank) => !blank.string),
    ),
    code: fill(source, blanks),
    strings,
    elements,
  };
}

/** Reads a stylesheet: `text` without comments, `code` also without strings and url() bodies. */
export function readCss(source: string): Pick<Source, "text" | "code"> {
  const comments: Span[] = [];
  const all: Span[] = [];
  const token =
    /\/\*[\s\S]*?(?:\*\/|$)|"(?:\\[\s\S]|[^"\\\n])*"?|'(?:\\[\s\S]|[^'\\\n])*'?|\burl\(\s*(?!["'\s])[^)]*/gi;
  for (const { 0: found, index } of source.matchAll(token)) {
    const to = index + found.length;
    const comment = found.startsWith("/*");
    if (comment) comments.push({ from: index, to });
    all.push({ from: index + (comment ? 0 : /^url/i.test(found) ? 4 : 1), to });
  }
  return { text: fill(source, comments), code: fill(source, all) };
}

export function lineOf(text: string, offset: number): number {
  let line = 1;
  for (let index = text.indexOf("\n"); index !== -1 && index < offset; line += 1)
    index = text.indexOf("\n", index + 1);
  return line;
}

/** `AlertDialog`, `Alert Dialog` and `alert-dialog` are one component: "alert-dialog". */
export function componentName(name: string): string {
  return name
    .trim()
    .replace(/Preview$/, "")
    .replace(/([a-z\d])(?=[A-Z])|([A-Z])(?=[A-Z][a-z])/g, "$&-")
    .replace(/[\s-]+/g, "-")
    .toLowerCase();
}

export interface BaseUiImports {
  /** Local name to component: `Dialog as DialogPrimitive` gives DialogPrimitive to "dialog". */
  readonly names: ReadonlyMap<string, string>;
  /** Names of `import * as Base`, whose members are the components. */
  readonly namespaces: ReadonlySet<string>;
}

/** The names a file imports from Base UI, from an entry and from the package root. */
export function baseUiImports(text: string): BaseUiImports {
  const names = new Map<string, string>();
  const namespaces = new Set<string>();
  const statement =
    /\bimport\s*(?:type\s*)?(?:\{([^}]*)\}|\*\s*as\s+([\w$]+))\s*from\s*["']@base-ui\/react(?:\/([\w-]+))?["']/g;
  for (const [, list = "", namespace, entry] of text.matchAll(statement)) {
    if (namespace !== undefined) namespaces.add(namespace);
    for (const part of list.split(",")) {
      const [, name, local] = /^\s*(?:type\s+)?([\w$]+)(?:\s+as\s+([\w$]+))?\s*$/.exec(part) ?? [];
      if (name !== undefined) names.set(local ?? name, entry ?? componentName(name));
    }
  }
  return { names, namespaces };
}

/** The folder of the installed package, in the project or hoisted to a folder above it. */
export function installedPackage(root: string): string | undefined {
  for (let folder = root; ; folder = dirname(folder)) {
    const path = join(folder, "node_modules", "@base-ui", "react");
    if (existsSync(join(path, "package.json"))) return path;
    if (dirname(folder) === folder) return undefined;
  }
}

/** Every bullet of a release note under its heading, with the lines that continue it. */
export function releaseSections(text: string): Map<string, string[]> {
  const sections = new Map<string, string[]>();
  let bullets: string[] = [];
  for (const line of text.split("\n")) {
    const heading = /^## (.+)$/.exec(line)?.[1];
    if (heading !== undefined) {
      bullets = [];
      sections.set(heading.trim(), bullets);
    } else if (line.startsWith("- ")) bullets.push(line.slice(2));
    else if (/^\s+\S/.test(line) && bullets.length > 0)
      bullets.push(`${bullets.pop() ?? ""} ${line.trim()}`);
  }
  const noise = /<br \/>|\s*\(\[#\d+\]\([^)]*\)\)/g;
  return new Map(
    [...sections].map(([name, list]) => [name, list.map((item) => item.replace(noise, ""))]),
  );
}

// --- The audit.

type Severity = "warning" | "error";
const RANK: Record<Severity | "none", number> = { warning: 1, error: 2, none: 3 };

interface Rule {
  readonly id: string;
  readonly files: "code" | "css" | "module";
  readonly severity: Severity;
  readonly pattern: string;
  /** One finding per file, with the lines: the whole file has one cause. */
  readonly perFile?: boolean | undefined;
  /** Where the pattern is matched: "text" keeps strings (the default), "code" blanks them, "classes" is each class name. */
  readonly in?: "text" | "code" | "classes" | undefined;
  readonly message: string;
  readonly fix: string;
  readonly reference: string;
}

/** The rules that the script decides itself; the others are in the rule file. */
const OWN_RULES = [
  "button-render-link",
  "popup-without-portal",
  "popup-without-positioner",
  "dialog-without-title",
  "cli-config",
  "banned-package",
  "utility-package",
];

interface RuleFile {
  readonly rules: readonly Rule[];
  readonly packages: readonly {
    readonly name: string;
    readonly reason: string;
    /** The package belongs to a utility framework: the rule is utility-package. */
    readonly utility?: boolean | undefined;
  }[];
  readonly packagePrefixes: readonly { readonly prefix: string; readonly reason: string }[];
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

/** Base UI components whose popup sits in a Positioner inside a Portal. */
const POSITIONED = new Set([
  "autocomplete",
  "combobox",
  "context-menu",
  "menu",
  "menubar",
  "popover",
  "preview-card",
  "select",
  "tooltip",
]);
/** Base UI components whose popup sits directly in a Portal and needs a Title. */
const MODAL = new Set(["dialog", "alert-dialog", "drawer"]);

const SKIP_DIRS = new Set(["node_modules", "dist", "build", "coverage", "out"]);
const CODE_FILE = /\.(ts|tsx|js|jsx|mts|mjs)$/;
const CSS_FILE = /\.css$/;

function parseArgs(argv: readonly string[]) {
  const paths: string[] = [];
  let root: string | undefined;
  let failOn: Severity | "none" = "error";
  let rules = join(dirname(import.meta.dir), "..", "assets", "shadcn-base-ui", "audit-rules.json");
  let json = false;
  let migrate = false;
  const skip: string[] = [];
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] ?? "";
    const value = () => {
      const next = argv[index + 1];
      if (next === undefined || next.startsWith("--")) throw new InputError(`${arg} needs a value`);
      index += 1;
      return next;
    };
    if (arg === "--help" || arg === "-h") {
      console.log(USAGE);
      process.exit(0);
    } else if (arg === "--root") root = resolve(value());
    else if (arg === "--rules") rules = resolve(value());
    else if (arg === "--skip") skip.push(value());
    else if (arg === "--migrate") migrate = true;
    else if (arg === "--json") json = true;
    else if (arg === "--fail-on") {
      const level = value();
      if (level !== "error" && level !== "warning" && level !== "none")
        throw new InputError(`--fail-on: unknown level ${level}`);
      failOn = level;
    } else if (arg.startsWith("--")) throw new InputError(`unknown option ${arg}`);
    else paths.push(resolve(arg));
  }
  if (paths.length === 0) paths.push(join(root ?? process.cwd(), "src"));
  return { paths, root, failOn, rules, skip, migrate, json };
}

function isRule(value: unknown): value is Rule {
  if (!isRecord(value)) return false;
  const { id, files, severity, pattern, message, fix, reference, perFile, in: where } = value;
  return (
    typeof id === "string" &&
    (files === "code" || files === "css" || files === "module") &&
    (severity === "error" || severity === "warning") &&
    typeof pattern === "string" &&
    (perFile === undefined || typeof perFile === "boolean") &&
    (where === undefined || where === "text" || where === "code" || where === "classes") &&
    typeof message === "string" &&
    typeof fix === "string" &&
    typeof reference === "string"
  );
}

function isRuleFile(value: unknown): value is RuleFile {
  if (!isRecord(value)) return false;
  const { rules, packages, packagePrefixes } = value;
  return (
    Array.isArray(rules) &&
    rules.every(isRule) &&
    Array.isArray(packages) &&
    packages.every(
      (entry) =>
        isRecord(entry) &&
        typeof entry["name"] === "string" &&
        typeof entry["reason"] === "string" &&
        (entry["utility"] === undefined || typeof entry["utility"] === "boolean"),
    ) &&
    Array.isArray(packagePrefixes) &&
    packagePrefixes.every(
      (entry) =>
        isRecord(entry) &&
        typeof entry["prefix"] === "string" &&
        typeof entry["reason"] === "string",
    )
  );
}

function loadRules(path: string): RuleFile {
  if (!existsSync(path)) throw new InputError(`rule file not found: ${path}`);
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new InputError(`rule file is not valid JSON: ${path}: ${String(error)}`);
  }
  if (!isRuleFile(parsed)) throw new InputError(`rule file has the wrong shape: ${path}`);
  return parsed;
}

function collect(path: string, out: string[]): void {
  if (!existsSync(path)) throw new InputError(`path not found: ${path}`);
  if (statSync(path).isFile()) {
    if (CODE_FILE.test(path) || CSS_FILE.test(path)) out.push(path);
    return;
  }
  for (const name of readdirSync(path).toSorted()) {
    if (SKIP_DIRS.has(name) || name.startsWith(".")) continue;
    const child = join(path, name);
    const stat = statSync(child, { throwIfNoEntry: false });
    if (stat === undefined) continue; // a link that points nowhere
    if (stat.isDirectory()) collect(child, out);
    else if ((CODE_FILE.test(name) && !name.endsWith(".d.ts")) || CSS_FILE.test(name))
      out.push(child);
  }
}

/** The offsets of class strings that hold two or more utilities, at least one with a hyphen. */
function classOffsets({ text, code, strings, elements }: Source, utility: RegExp): number[] {
  const ranges = elements.flatMap(({ attributes }) =>
    [...attributes].filter(([name]) => /^class$|[cC]lassName$/.test(name)).map(([, span]) => span),
  );
  for (const { 0: call, index } of code.matchAll(
    /\b(?:cn|clsx|cx|cva|twMerge)\s*\(|\bclassName:/g,
  )) {
    let depth = 0;
    let to = index + call.length - 1;
    do {
      if (code[to] === "(") depth += 1;
      if (code[to] === ")") depth -= 1;
      to += 1;
    } while (
      to < code.length &&
      (depth > 0 || (call.endsWith(":") && !/[,}\n]/.test(code[to] ?? "")))
    );
    ranges.push({ from: index, to });
  }
  return ranges.flatMap(({ from, to }) => {
    const inside = strings.filter((string) => string.from >= from && string.to <= to);
    const found = inside.flatMap((string) =>
      [...text.slice(string.from, string.to).matchAll(/\S+/g)]
        .map((word) => ({ name: word[0], at: string.from + word.index }))
        .filter(({ name }) => name.search(utility) === 0),
    );
    const [first] = found;
    return first !== undefined && found.length > 1 && found.some(({ name }) => /\w-\S/.test(name))
      ? [first.at]
      : [];
  });
}

interface Part {
  readonly component: string;
  readonly part: string;
  /** How the file writes the component: `DialogPrimitive`, `Base.Dialog`. */
  readonly local: string;
}

/** `const DialogPortal = DialogPrimitive.Portal;`: a second name of a part. */
function aliasesOf(code: string): Map<string, string> {
  return new Map(
    [...code.matchAll(/\bconst\s+([A-Z]\w*)\s*=\s*([A-Z]\w*(?:\.[A-Z]\w*)+)\s*;/g)].map(
      ([, name = "", part = ""]) => [name, part],
    ),
  );
}

/** What the scanned code defines a component as. */
interface Definitions {
  /** Components that render a Base UI button, close or trigger. */
  readonly buttons: Set<string>;
  /** Components built with useRender, which give the rendered element no role. */
  readonly plain: Set<string>;
  /** Component to the components it spreads its props on. */
  readonly passes: Map<string, readonly string[]>;
  /** Components that read the prop asChild themselves. */
  readonly asChild: Set<string>;
}

/** Reads the top-level components of a file into the definitions. */
function define({ text, code, elements }: Source, into: Definitions): void {
  const imports = baseUiImports(text);
  const starts = [
    ...code.matchAll(/^(?:export\s+)?(?:default\s+)?(?:function|const|class|let)\s+(\w+)/gm),
  ];
  for (const [at, { 1: name = "", index }] of starts.entries()) {
    if (!/^[A-Z]/.test(name)) continue;
    const to = starts[at + 1]?.index ?? code.length;
    const body = code.slice(index, to);
    const base = elements.some((element) => {
      const part = partOf(element, imports);
      const own = element.from >= index && element.from < to;
      return own && part !== undefined && actsAsButton(element, imports);
    });
    const spread = elements.filter(
      (element) => element.from >= index && element.from < to && element.attributes.has("..."),
    );
    into.passes.set(
      name,
      spread.map((element) => element.name),
    );
    if (base) into.buttons.add(name);
    else if (/\buseRender\s*\(/.test(body)) into.plain.add(name);
    if (/\basChild\b(?!\s*[/>])/.test(body.replace(/<[A-Z][^<]*/g, ""))) into.asChild.add(name);
  }
}

/** `DialogPrimitive.Popup` is the part Popup of "dialog"; undefined for anything else. */
function partOf(
  element: JsxElement,
  { names, namespaces }: BaseUiImports,
  aliases?: ReadonlyMap<string, string>,
): Part | undefined {
  const words = (aliases?.get(element.name) ?? element.name).split(".");
  const [first = "", second = ""] = words;
  const inNamespace = namespaces.has(first);
  const component = inNamespace ? componentName(second) : names.get(first);
  if (component === undefined) return undefined;
  const depth = inNamespace ? 2 : 1;
  return { component, part: words[depth] ?? "", local: words.slice(0, depth).join(".") };
}

/** The elements around an element, the nearest first. */
function ancestors(element: JsxElement): JsxElement[] {
  return element.parent === undefined ? [] : [element.parent, ...ancestors(element.parent)];
}

/** The parts that get role="button": a Button, a Close, and a trigger that opens on press. */
function actsAsButton(element: JsxElement, imports: BaseUiImports): boolean {
  const part = partOf(element, imports);
  const name = part === undefined ? element.name : `${part.component}.${part.part}`;
  if (/^(tooltip|preview-?card|hover-?card|context-?menu)/i.test(name)) return false;
  return /^button\.$|(^|[\w.])(Button|ButtonPrimitive|Trigger|Close)$/.test(name);
}

const LINK_FIX =
  "render a plain <a> (or the router link) with the button styles, as ButtonLink in templates/shadcn-base-ui/button/Button.tsx";

function structuralFindings(
  shown: string,
  raw: string,
  { text, code, elements }: Source,
  definitions: Definitions,
): Finding[] {
  const findings: Finding[] = [];
  const add = (
    element: JsxElement,
    finding: Pick<Finding, "rule" | "severity" | "message" | "fix" | "reference">,
  ): void => {
    findings.push({ ...finding, file: shown, line: lineOf(raw, element.from) });
  };
  const imports = baseUiImports(text);
  const aliases = aliasesOf(code);
  const parts = new Map(elements.map((element) => [element, partOf(element, imports, aliases)]));
  const inFile = (component: string, part: string): boolean =>
    [...parts.values()].some((found) => found?.component === component && found.part === part);

  for (const element of elements) {
    const { parent } = element;
    if (
      parent !== undefined &&
      element.inAttribute === "render" &&
      /^a$|(^|[\w.])Link$/.test(element.name) &&
      actsAsButton(parent, imports) &&
      (definitions.buttons.has(parent.name) || !definitions.plain.has(parent.name))
    ) {
      const native = parent.attributes.get("nativeButton");
      const forced =
        native !== undefined && /=\s*\{\s*false\s*\}/.test(code.slice(native.from, native.to));
      const certain = parts.get(parent) !== undefined || definitions.buttons.has(parent.name);
      add(parent, {
        rule: "button-render-link",
        severity: certain && !definitions.plain.has(parent.name) && forced ? "error" : "warning",
        message: !certain
          ? `A link rendered through ${parent.name}: its definition was not read or shows no Base UI button, so what it renders is not known. If it is one, the link gets ${forced ? 'role="button" and is announced as a button' : 'type="button", and nativeButton={false} would announce it as a button'}`
          : forced
            ? 'With nativeButton={false} Base UI sets role="button" on the rendered element, so the link is announced as a button'
            : 'A link rendered as a button: Base UI gives it type="button" and expects a <button>; nativeButton={false} would announce it as a button',
        fix: certain
          ? LINK_FIX.replace("render", "Render")
          : `Look at the rendered element first. When it has one of these attributes: ${LINK_FIX}`,
        reference: "references/shadcn-base-ui/composition.md",
      });
    }

    const popup = parts.get(element);
    if (popup?.part !== "Popup") continue;
    const { component, local } = popup;
    const outer = ancestors(element);
    const isRoot = (candidate: JsxElement): boolean => {
      const found = parts.get(candidate);
      return found?.component === component && /^(Submenu)?Root$/.test(found.part);
    };
    // Parts beyond the nearest root belong to another popup.
    const root = outer.findIndex(isRoot);
    const around = root === -1 ? outer : outer.slice(0, root);
    const index = (part: string): number =>
      around.findIndex((candidate) => {
        const found = parts.get(candidate);
        return found?.component === component && found.part === part;
      });
    const unknown = around.some(
      (candidate) => /^[A-Z]/.test(candidate.name) && parts.get(candidate) === undefined,
    );
    // With its root in sight the popup needs the part around it; without, the file must have it.
    const missing = (part: string): boolean =>
      index(part) === -1 && (root !== -1 && !unknown ? true : !inFile(component, part));
    const severity = unknown ? "warning" : "error";
    const positioned = POSITIONED.has(component);
    const outside = positioned && index("Positioner") > index("Portal") && index("Portal") !== -1;
    if ((positioned || MODAL.has(component)) && (missing("Portal") || outside)) {
      add(element, {
        rule: "popup-without-portal",
        severity,
        message: `${local}.${outside ? "Positioner" : "Popup"} is not inside ${local}.Portal; Base UI throws "Portal is missing" at the first render`,
        fix: `Wrap it: <${local}.Portal>${positioned ? `<${local}.Positioner>` : ""}<${local}.Popup>`,
        reference: "references/shadcn-base-ui/overlays.md",
      });
    }
    if (positioned && missing("Positioner")) {
      add(element, {
        rule: "popup-without-positioner",
        severity,
        message: `${local}.Popup has no ${local}.Positioner around it; Base UI throws "PositionerContext is missing" when it opens`,
        fix: `Put <${local}.Positioner> between the portal and the popup; side, align and offsets go on it`,
        reference: "references/shadcn-base-ui/overlays.md",
      });
    }
    const named = element.attributes.has("aria-label") || element.attributes.has("aria-labelledby");
    if (MODAL.has(component) && !named) {
      const inside = elements.filter((inner) => ancestors(inner).includes(element));
      const nearestPopup = (inner: JsxElement) =>
        ancestors(inner).find((candidate) => parts.get(candidate)?.part === "Popup");
      const titled = inside.some(
        (inner) => parts.get(inner)?.part === "Title" && nearestPopup(inner) === element,
      );
      // Contents that come from elsewhere may hold the title: then one in the file is enough.
      const open =
        element.attributes.has("...") ||
        [element, ...inside].some(
          (inner) => inner.dynamic || (/^[A-Z]/.test(inner.name) && parts.get(inner) === undefined),
        );
      if (!titled && !(open && inFile(component, "Title"))) {
        add(element, {
          rule: "dialog-without-title",
          severity: "warning",
          message: `${local}.Popup has no ${local}.Title; a dialog without a title has no accessible name`,
          fix: `Render <${local}.Title> inside the popup (hide it visually if the design has none)`,
          reference: "references/shadcn-base-ui/accessibility.md",
        });
      }
    }
  }
  return findings;
}

function checkPackage(root: string, ruleFile: RuleFile): Finding[] {
  const findings: Finding[] = [];
  const manifest = join(root, "package.json");
  if (existsSync(join(root, "components.json"))) {
    findings.push({
      rule: "cli-config",
      severity: "warning",
      file: relative(process.cwd(), join(root, "components.json")) || "components.json",
      line: 1,
      message: "A shadcn CLI configuration in the project: `add` writes generated code into it",
      fix: "Generate reference code in a scratch folder outside the project and delete components.json here",
      reference: "references/shadcn-base-ui/setup.md",
    });
  }
  if (!existsSync(manifest)) return findings;
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(manifest, "utf8"));
  } catch (error) {
    throw new InputError(`package.json is not valid JSON: ${String(error)}`);
  }
  if (parsed === null || typeof parsed !== "object")
    throw new InputError(`package.json is not a JSON object: ${manifest}`);
  const fields = isRecord(parsed) ? parsed : {};
  const deps = new Map<string, string>();
  for (const key of [
    "dependencies",
    "devDependencies",
    "peerDependencies",
    "optionalDependencies",
  ]) {
    const block = fields[key];
    if (!isRecord(block)) continue;
    for (const [name, version] of Object.entries(block)) {
      // "prims": "npm:@radix-ui/react-slot@1" installs the package after npm:.
      const alias = typeof version === "string" ? /^npm:(@?[^@]+)/.exec(version)?.[1] : undefined;
      deps.set(name, alias ?? name);
    }
  }
  const shown = relative(process.cwd(), manifest) || "package.json";
  for (const [name, target] of deps) {
    const banned = ruleFile.packages.find((entry) => entry.name === target);
    const prefixed = ruleFile.packagePrefixes.find((entry) => target.startsWith(entry.prefix));
    const reason = banned?.reason ?? prefixed?.reason;
    if (reason !== undefined) {
      findings.push({
        rule: banned?.utility === true ? "utility-package" : "banned-package",
        severity: "error",
        file: shown,
        line: 1,
        message: `${name}: ${reason}`,
        fix: `Remove ${name} and rewrite its uses`,
        reference: "references/shadcn-base-ui/setup.md",
      });
    }
  }
  return findings;
}

const IGNORE = /component-audit-ignore\s+([\w-]+)(?::\s*(?!\*\/)(\S.*))?/;
/** The word alone on a line: a marker that somebody did not finish, and no sentence about it. */
const BARE_IGNORE = /^\s*\{?\s*(?:\/[/*])?[\s*]*component-audit-ignore:?[\s*/]*\}?\s*$/;

interface Marker {
  readonly line: number;
  /** The last line it covers: the next one only when no code stands beside the marker. */
  readonly last: number;
  readonly rule: string;
  used: boolean;
}

/** The ignore markers of a file, each with the 1-based line it stands on; a marker without a reason is reported instead. */
function ignoreMarkers(raw: string, shown: string, findings: Finding[]): Marker[] {
  const markers: Marker[] = [];
  raw.split("\n").forEach((line, index) => {
    const marker = IGNORE.exec(line) ?? BARE_IGNORE.exec(line);
    if (marker === null) return;
    // In a block comment the end of the comment is not the reason.
    if ((marker[2] ?? "").replace(/\*\/\}?\s*$/, "").trim() === "") {
      findings.push({
        rule: "ignore-without-reason",
        severity: "error",
        file: shown,
        line: index + 1,
        message: `component-audit-ignore ${marker[1] ?? "names no rule and"} has no reason`,
        fix: "Write the reason after a colon, or remove the marker and fix the code",
        reference: "references/shadcn-base-ui/overview.md",
      });
      return;
    }
    const rule = marker[1];
    if (rule === undefined) return;
    // Braces belong to the comment only as a pair around it, as in JSX.
    const alone =
      line
        .replace(/^\s*\{\s*\/\*.*\*\/\s*\}|^(?:(?!\/\*).)*\*\/\s*\}?|\/\/.*|\/\*.*?(\*\/|$)/g, "")
        .trim() === "";
    markers.push({ line: index + 1, last: index + (alone ? 2 : 1), rule, used: false });
  });
  return markers;
}

/** Drops the findings a marker on their line or the line above accepts, and marks those markers used. */
function accept(findings: readonly Finding[], markers: readonly Marker[]): Finding[] {
  return findings.filter((finding) => {
    const marker = markers.find(
      (m) => m.rule === finding.rule && m.line <= finding.line && finding.line <= m.last,
    );
    if (marker === undefined) return true;
    marker.used = true;
    return false;
  });
}

/** Joins the findings of a rule that has one cause per file into its first, which names the other lines. */
function oncePerFile(findings: readonly Finding[], { rules }: RuleFile): Finding[] {
  const once = new Set(rules.filter((rule) => rule.perFile === true).map((rule) => rule.id));
  return findings.flatMap((finding) => {
    if (!once.has(finding.rule)) return [finding];
    const lines = findings.filter((f) => f.rule === finding.rule).map((f) => f.line);
    if (lines[0] !== finding.line) return [];
    if (lines.length === 1) return [finding];
    const more = `on ${lines.length} lines: ${lines.slice(0, 5).join(", ")}${lines.length > 5 ? ", ..." : ""}`;
    return [{ ...finding, message: `${finding.message} (${more})` }];
  });
}

function main(argv: readonly string[]): number {
  const options = parseArgs(argv);
  const ruleFile = loadRules(options.rules);
  const skipped = skippedRules(options.skip, [
    ...ruleFile.rules.map((rule) => rule.id),
    ...OWN_RULES,
  ]);
  const compiled = ruleFile.rules.map((rule) => {
    try {
      return { rule, regex: new RegExp(rule.pattern, rule.files === "code" ? "g" : "gi") };
    } catch (error) {
      throw new InputError(`rule ${rule.id}: bad pattern: ${String(error)}`);
    }
  });

  const files: string[] = [];
  for (const path of options.paths) collect(path, files);
  if (files.length === 0) {
    throw new InputError(
      `no .ts, .tsx, .js, .jsx, .mts, .mjs or .css file under ${options.paths.map((path) => relative(process.cwd(), path) || ".").join(", ")}`,
    );
  }

  const owners = [...new Set(files.map((file) => dirname(file)))].map(ownerOf);
  const roots =
    options.root === undefined
      ? [...new Set(owners)].filter((folder) => folder !== undefined)
      : [options.root];
  const isKept = ({ rule }: Finding): boolean => !skipped.has(rule);
  const findings: Finding[] = roots
    .flatMap((root) => checkPackage(root, ruleFile))
    .filter((finding) => isKept(finding));
  const manifests = roots.map((root) => join(root, "package.json")).filter(existsSync);
  const packagesChecked =
    manifests.length > 0 && (options.root !== undefined || !owners.includes(undefined));
  if (!packagesChecked)
    console.error(
      `component-audit: no package.json in ${options.root ?? `${process.cwd()} or above the files`}: packages not checked`,
    );
  const definitions: Definitions = {
    buttons: new Set(),
    plain: new Set(),
    passes: new Map(),
    asChild: new Set(),
  };
  const sources = files.map((file) => {
    const css = CSS_FILE.test(file);
    const raw = readFileSync(file, "utf8");
    const source: Source = css
      ? { ...readCss(raw), strings: [], elements: [] }
      : readCode(raw, !/\.m?ts$/.test(file));
    if (!css) define(source, definitions);
    return { file, css, raw, source };
  });
  const usesBaseUi =
    manifests.some((manifest) => /"(?:npm:)?@base-ui/.test(readFileSync(manifest, "utf8"))) ||
    sources.some(({ source }) => /["']@base-ui(-components)?\/react/.test(source.text));
  if (!usesBaseUi) {
    const why =
      "no @base-ui/react in the package.json or the code: these rules are for a library on Base UI";
    if (!options.migrate)
      throw new InputError(`${why}; --migrate judges one that is about to move to it`);
    console.error(`component-audit: ${why}`);
  }
  tellSkipped("component-audit", skipped);
  // `export { MenuTrigger as DropdownMenuTrigger }`: the same component under a second name.
  const { buttons, plain, passes, asChild } = definitions;
  const seconds = sources.flatMap(({ source }) => [
    ...source.code.matchAll(/\b([A-Z]\w*)\s+as\s+([A-Z]\w*)/g),
  ]);
  for (let before = -1; before !== buttons.size;) {
    before = buttons.size;
    for (const [, name = "", second = ""] of seconds)
      for (const kind of [buttons, plain, asChild]) if (kind.has(name)) kind.add(second);
    // A wrapper of a wrapper is a button too: it hands `render` on with its props.
    for (const [name, targets] of passes)
      if (!plain.has(name) && targets.some((target) => buttons.has(target) && !plain.has(target)))
        buttons.add(name);
  }
  for (const { file, css, raw, source } of sources) {
    const module = file.endsWith(".module.css");
    const shown = relative(process.cwd(), file) || file;
    const fileFindings: Finding[] = [];
    const markers = ignoreMarkers(raw, shown, findings);
    for (const { rule, regex } of compiled) {
      const applies = rule.files === "code" ? !css : rule.files === "css" ? css : module;
      if (!applies) continue;
      const offsets =
        rule.in === "classes"
          ? classOffsets(source, regex)
          : [...(rule.in === "code" ? source.code : source.text).matchAll(regex)].map(
              (match) => match.index,
            );
      // A component that reads asChild itself is reported where it does, not at each use.
      const handled = new Set(
        rule.id !== "as-child"
          ? []
          : source.elements
              .filter((element) => definitions.asChild.has(element.name))
              .map((element) => element.attributes.get("asChild")?.from),
      );
      const lines = offsets
        .filter((offset) => !handled.has(offset))
        .map((offset) => lineOf(raw, offset));
      for (const line of new Set(lines)) {
        fileFindings.push({
          rule: rule.id,
          severity: rule.severity,
          file: shown,
          line,
          message: rule.message,
          fix: rule.fix,
          reference: rule.reference,
        });
      }
    }
    if (!css) fileFindings.push(...structuralFindings(shown, raw, source, definitions));
    const kept = fileFindings.filter((finding) => isKept(finding));
    findings.push(...oncePerFile(accept(kept, markers), ruleFile));
    for (const marker of markers.filter((m) => !m.used && !skipped.has(m.rule))) {
      findings.push({
        rule: "ignore-unused",
        severity: "error",
        file: shown,
        line: marker.line,
        message: `component-audit-ignore ${marker.rule} silences no finding on its line or the next`,
        fix: "Remove the marker: the exception it records no longer applies",
        reference: "references/shadcn-base-ui/overview.md",
      });
    }
  }

  findings.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
  const failing = findings.filter((finding) => RANK[finding.severity] >= RANK[options.failOn]);
  if (options.json) {
    console.log(
      JSON.stringify(
        {
          files: files.length,
          packagesChecked,
          skipped: [...skipped],
          findings,
          failing: failing.length,
        },
        null,
        2,
      ),
    );
  } else {
    // The fix of a rule stands under its first finding only.
    const explained = new Set<string>();
    for (const finding of findings) {
      console.log(
        `${finding.file}:${finding.line}: ${finding.severity} ${finding.rule}: ${finding.message}`,
      );
      if (!explained.has(finding.fix)) console.log(`  fix: ${finding.fix} (${finding.reference})`);
      explained.add(finding.fix);
    }
    console.log(
      `${files.length} file(s), ${findings.length} finding(s), ${failing.length} at or above ${options.failOn}`,
    );
  }
  return failing.length > 0 ? 1 : 0;
}

if (import.meta.main) {
  try {
    process.exit(main(process.argv.slice(2)));
  } catch (error) {
    if (error instanceof InputError || (error instanceof Error && "syscall" in error)) {
      console.error(`component-audit: ${error.message}`);
      console.error("Run with --help for usage.");
      process.exit(2);
    }
    throw error;
  }
}
