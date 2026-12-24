#!/usr/bin/env bun
/**
 * Finds Zod API written from memory of Zod 3 or early Zod 4: removed
 * parameters and methods and deprecated forms. Agents
 * write these by habit; some compile and do nothing (an ignored error
 * parameter), some fail only at run time.
 *
 *   bun legacy-scan.ts [paths...] [--root <dir>] [--fail-on removed|deprecated|legacy|none] [--rules <file>] [--json]
 *
 * paths      files or folders. Default: the current folder. Folders named
 *            node_modules, dist, build, coverage, out and folders that
 *            start with a dot are skipped, and so are declaration files.
 *            Only files that import zod, zod/mini or @zod/mini are read.
 * --root     start in this folder: the default paths, the paths and files
 *            named here and what is read next to the project count from it.
 * --fail-on  the lowest severity that makes the exit code 1. Default:
 *            deprecated. Each finding of removed and deprecated API has a
 *            line of its own. What Zod does not deprecate is counted in one
 *            line at the end: legacy (the documentation names another form;
 *            --fail-on legacy lists each and fails on it) and style (a
 *            matter of taste: it never fails). --json holds every finding.
 * --rules    the rule list. Default: assets/zod/legacy-api.json of this
 *            skill. Each rule has id, severity, pattern, message,
 *            replacement and optional conditions: lineAlso (the line must
 *            also match), insideCall (the match counts only inside the
 *            arguments of a call of such a method, or in a file that names
 *            RefinementCtx), argumentOf (the match is a key of an object
 *            that such a call takes; the call reads `z.min(` or, for a later
 *            argument, `z.min,`). In a pattern `\bz\.` stands for every name
 *            the file gives to Zod, %ARGS% for brackets with arguments,
 *            %SCHEMA% for a name assigned from Zod, ending in schema or
 *            starting with a capital, %ERROR% for a name tested with
 *            `instanceof ZodError`.
 * --json     print one JSON object instead of text.
 *
 * The scan matches regular expressions after blanking comments, regular
 * expression literals and the text of strings, templates and JSX, and after
 * joining chains that are broken over lines. It does not run the compiler: a
 * name that only looks like a Zod call can be reported, and a schema or an
 * error of another file under a lower-case name can be missed, as can a member
 * of Zod imported under another name (`nativeEnum as ne`). The type check
 * finds the removed forms. Read each reported line before changing it.
 *
 * Exit codes:
 *   0  no finding at or above the --fail-on severity
 *   1  at least one finding at or above it (each is listed)
 *   2  input error (missing or unreadable path, no file that imports zod under
 *      the paths, unreadable rule file, bad argument)
 *
 * Needs only Bun. It reads files and changes nothing.
 */

import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";

const USAGE = `Usage: bun legacy-scan.ts [paths...] [--root <dir>] [--fail-on removed|deprecated|legacy|none] [--rules <file>] [--json]

Lists Zod 3 and deprecated Zod API in files that import Zod.

Examples:
  bun legacy-scan.ts src                      fail on removed and deprecated API
  bun legacy-scan.ts src --fail-on removed    fail only on API that is gone
  bun legacy-scan.ts src --json               one JSON object

Exit codes: 0 nothing at or above --fail-on, 1 findings, 2 input error.`;

const SEVERITIES = ["style", "legacy", "deprecated", "removed"] as const;
type Severity = (typeof SEVERITIES)[number];

function isSeverity(value: unknown): value is Severity {
  return SEVERITIES.some((severity) => severity === value);
}

/** A severity that --fail-on takes: style never fails. */
const canFail = (value: unknown): value is Exclude<Severity, "style"> =>
  isSeverity(value) && value !== "style";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

interface Rule {
  readonly id: string;
  readonly severity: Severity;
  readonly pattern: string;
  readonly lineAlso: string | undefined;
  readonly insideCall: string | undefined;
  readonly argumentOf: string | undefined;
  readonly message: string;
  readonly replacement: string;
}

interface Finding {
  readonly file: string;
  readonly line: number;
  readonly column: number;
  readonly rule: string;
  readonly severity: Severity;
  readonly message: string;
  readonly replacement: string;
  readonly text: string;
}

class InputError extends Error {}

const SKIPPED_FOLDERS = new Set(["node_modules", "dist", "build", "coverage", "out"]);
const SOURCE_FILE = /\.[cm]?[jt]sx?$/;
const DECLARATION_FILE = /\.d\.[cm]?ts$/;
const IMPORTS_ZOD =
  /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*)["'](?:zod|zod\/[\w/-]+|@zod\/mini)["']/;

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

/** The tokens a rule may use, and `\bz\.`, which stands for every name the file gives to Zod. */
function expander(code: string): (pattern: string) => string {
  const zod = zodMember(code);
  const names = (pattern: RegExp): string[] =>
    [...code.matchAll(pattern)].flatMap(([, name]) => (name === undefined ? [] : [name]));
  const schemas = names(new RegExp(`([\\w$]+)\\s*(?::[^=;(){}]*)?=\\s*${zod}`, "g"));
  const errors = names(/([\w$]+)\s+instanceof\s+(?:[\w$]+\s*\.\s*)?ZodError\b/g);
  let args = "[^()]*";
  for (let depth = 0; depth < 5; depth += 1) args = `(?:[^()]|\\(${args}\\))*`;
  const assigned = schemas.length > 0 ? `${oneOf(new Set(schemas))}|` : "";
  const schema = `(?<![\\w$])(?:${assigned}[\\w$]*[sS]chema|[A-Z][\\w$]*)`;
  const error = errors.length > 0 ? `(?<![\\w$.])(?:${oneOf(new Set(errors))})` : "(?!)";
  return (pattern) =>
    pattern
      .replaceAll("%ARGS%", () => `\\(${args}\\)`)
      .replaceAll("%SCHEMA%", () => schema)
      .replaceAll("%ERROR%", () => error)
      .replaceAll("\\bz\\.", () => zod);
}

/**
 * Joins the chains that a formatter breaks over lines, so that a rule sees
 * `z.string().email()` as one text. `at` holds the offset of each character
 * in the code.
 */
function joinChains(code: string): { text: string; at: number[] } {
  let text = "";
  const at: number[] = [];
  for (let index = 0; index < code.length; index += 1) {
    if (/\s/.test(code.charAt(index))) {
      let end = index;
      while (/\s/.test(code.charAt(end))) end += 1;
      if (/^\??\.[A-Za-z_]/.test(code.slice(end, end + 3))) {
        index = end - 1;
        continue;
      }
      for (; index < end - 1; index += 1) {
        text += code.charAt(index);
        at.push(index);
      }
    }
    text += code.charAt(index);
    at.push(index);
  }
  return { text, at };
}

function loadRules(path: string): Rule[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new InputError(`cannot read rules ${path}: ${errorText(error)}`);
  }
  const list = isRecord(parsed) ? parsed["rules"] : undefined;
  if (!Array.isArray(list)) throw new InputError(`${path}: "rules" must be a list`);
  return list.map((entry: unknown, index): Rule => {
    if (!isRecord(entry))
      throw new InputError(`${path}: rule ${index + 1} needs id, pattern, message and replacement`);
    const { id, severity, pattern, message, replacement } = entry;
    if (
      typeof id !== "string" ||
      typeof pattern !== "string" ||
      typeof message !== "string" ||
      typeof replacement !== "string"
    ) {
      throw new InputError(`${path}: rule ${index + 1} needs id, pattern, message and replacement`);
    }
    if (!isSeverity(severity)) throw new InputError(`${path}: rule ${id} has an unknown severity`);
    const optional = (name: string): string | undefined => {
      const value = entry[name];
      return typeof value === "string" ? value : undefined;
    };
    const rule = {
      id,
      severity,
      pattern,
      lineAlso: optional("lineAlso"),
      insideCall: optional("insideCall"),
      argumentOf: optional("argumentOf"),
      message,
      replacement,
    };
    try {
      const expand = expander("");
      for (const source of [pattern, rule.lineAlso, rule.insideCall, rule.argumentOf])
        if (source !== undefined) RegExp(expand(source));
    } catch (error) {
      throw new InputError(`${path}: rule ${id}: ${errorText(error)}`);
    }
    return rule;
  });
}

/** The spans of the arguments of every call that `call` matches. */
function argumentSpans(code: string, call: RegExp): [number, number][] {
  return [...code.matchAll(call)].map((match) => {
    const start = match.index + match[0].length;
    let depth = 1;
    let index = start;
    for (; index < code.length && depth > 0; index += 1) {
      if (code[index] === "(") depth += 1;
      else if (code[index] === ")") depth -= 1;
    }
    return [start, index];
  });
}

/** The offset of the bracket that is open at `at`, or -1. */
function openBracket(code: string, at: number): number {
  let depth = 0;
  for (let index = at - 1; index >= 0; index -= 1) {
    const char = code.charAt(index);
    if (")]}".includes(char)) depth += 1;
    else if ("([{".includes(char)) {
      if (depth === 0) return index;
      depth -= 1;
    }
  }
  return -1;
}

/**
 * The call that takes the object around `at` as an argument: `z.string(`
 * when the object is the first one, `z.string,` when it is a later one.
 */
function callOfObject(code: string, at: number): string {
  const brace = openBracket(code, at);
  if (code[brace] !== "{") return "";
  const before = code.slice(0, brace).trimEnd();
  if (before.endsWith("(")) return before.slice(-200);
  const open = before.endsWith(",") ? openBracket(code, before.length) : -1;
  return code[open] === "(" ? `${code.slice(Math.max(0, open - 200), open).trimEnd()},` : "";
}

interface Source {
  readonly file: string;
  readonly original: string;
  readonly code: string;
}

function loadSource(file: string): Source {
  const original = readSource(file);
  return { file, original, code: blankNoise(original, JSX_FILE.test(file)) };
}

function scanSource({ file, original, code }: Source, rules: readonly Rule[]): Finding[] {
  const { text, at } = joinChains(code);
  const expand = expander(code);
  const lines = original.split("\n");
  const findings: Finding[] = [];
  for (const rule of rules) {
    const lineAlso = rule.lineAlso === undefined ? undefined : new RegExp(expand(rule.lineAlso));
    const argumentOf =
      rule.argumentOf === undefined ? undefined : new RegExp(expand(rule.argumentOf));
    const spans =
      rule.insideCall === undefined || /\bRefinementCtx\b/.test(code)
        ? undefined
        : argumentSpans(
            text,
            new RegExp(expand(`(?:\\.|\\bz\\.)(?:${rule.insideCall})\\s*\\(`), "g"),
          );
    for (const match of text.matchAll(new RegExp(expand(rule.pattern), "g"))) {
      const { index } = match;
      if (spans?.some(([from, to]) => index >= from && index < to) === false) continue;
      if (argumentOf?.test(callOfObject(text, index)) === false) continue;
      if (lineAlso !== undefined) {
        const end = text.indexOf("\n", index);
        const line = text.slice(text.lastIndexOf("\n", index) + 1, end === -1 ? undefined : end);
        if (!lineAlso.test(line)) continue;
      }
      const offset = at[index] ?? 0;
      const line = code.slice(0, offset).split("\n").length;
      findings.push({
        file: relative(process.cwd(), file) || file,
        line,
        column: offset - code.lastIndexOf("\n", offset - 1),
        rule: rule.id,
        severity: rule.severity,
        message: rule.message,
        replacement: rule.replacement,
        text: (lines[line - 1] ?? "").trim(),
      });
    }
  }
  return findings.toSorted((a, b) => a.line - b.line || a.column - b.column);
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
  let failOn: Severity | "none" = "deprecated";
  let rulesPath = resolve(import.meta.dir, "../../assets/zod/legacy-api.json");
  let json = false;
  enterRoot(argv);
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === undefined) break;
    if (arg === "--root") index += 1;
    else if (arg === "--json") json = true;
    else if (arg === "--fail-on") {
      const value = argv[++index];
      if (value !== "none" && !canFail(value))
        throw new InputError("--fail-on needs removed, deprecated, legacy or none");
      failOn = value;
    } else if (arg === "--rules") {
      const value = argv[++index];
      if (value === undefined) throw new InputError("--rules needs a file");
      rulesPath = resolve(value);
    } else if (arg.startsWith("-")) throw new InputError(`unknown option ${arg}`);
    else paths.push(arg);
  }
  if (paths.length === 0) paths.push(".");
  const rules = loadRules(rulesPath);
  const files: string[] = [];
  const seen = new Set<string>();
  for (const path of paths) {
    if (!existsSync(path)) throw new InputError(`${path} does not exist`);
    collect(resolve(path), seen, files);
  }
  // A scan of files that do not use Zod measures nothing.
  const zodFiles = files.map(loadSource).filter(({ code }) => IMPORTS_ZOD.test(code));
  if (zodFiles.length === 0) throw new InputError(`no file under ${paths.join(", ")} imports zod`);
  const findings = zodFiles.flatMap((source) => scanSource(source, rules));
  const threshold = failOn === "none" ? Number.POSITIVE_INFINITY : SEVERITIES.indexOf(failOn);
  const failing = findings.filter((finding) => SEVERITIES.indexOf(finding.severity) >= threshold);

  const listed = findings.filter(
    ({ severity }) => !(severity === "style" || (severity === "legacy" && failOn !== "legacy")),
  );
  const counted = new Map<string, number>();
  for (const { rule } of findings.filter((finding) => !listed.includes(finding)))
    counted.set(rule, (counted.get(rule) ?? 0) + 1);

  if (json) {
    console.log(
      JSON.stringify(
        { files: zodFiles.length, failOn, findings, failing: failing.length },
        null,
        2,
      ),
    );
  } else {
    for (const finding of listed) {
      console.log(
        `${finding.file}:${finding.line}:${finding.column} ${finding.severity} ${finding.rule}: ${finding.message}`,
      );
      console.log(`    ${finding.text}`);
      console.log(`    use: ${finding.replacement}`);
    }
    if (counted.size > 0) {
      const what = [...counted].map(([rule, count]) => `${count} ${rule}`).join(", ");
      console.log(`not deprecated, another form is preferred (--json lists each): ${what}`);
    }
    const counts = SEVERITIES.map(
      (severity) =>
        `${findings.filter((finding) => finding.severity === severity).length} ${severity}`,
    );
    console.log(
      `${zodFiles.length} file(s) scanned: ${counts.toReversed().join(", ")}; failing on ${failOn}: ${failing.length}`,
    );
  }
  return failing.length > 0 ? 1 : 0;
}

try {
  process.exit(main(Bun.argv.slice(2)));
} catch (error) {
  if (error instanceof InputError) {
    console.error(`input error: ${error.message}\n\n${USAGE}`);
  } else console.error(`error: ${errorText(error)}`);
  process.exit(2);
}
