#!/usr/bin/env bun
/**
 * Checks a Vite project against the rules of the topic `vite`: the Vite
 * version, deprecated and unsafe options in the config files
 * (vite.config*.* and the files of --config in the scripts), the type check
 * in the build, the TypeScript setup Vite depends on, .gitignore, files in
 * public/, secret-looking public variables, replaced packages, and files
 * that run the Vite API under Bun with .env loading on.
 *
 *   bun vite-audit.ts [<dir> | --root <dir>] [--rules <file>] [--json] [--strict]
 *
 * It reads files only; it never runs the project, the config or a package
 * manager, and it changes nothing. Values of environment variables are
 * never printed, only their names. A folder, a prefix or a tsconfig that it
 * cannot work out from the text is a warning (`not-checked`).
 *
 * A project on an older major gets one warning for it and no finding of a rule
 * that holds only since a later major. A package without Vite gets that one
 * finding and no other. Vite+ (`vite-plus`) brings its own Vite, whose version is
 * not checked. A build without a type check is an error when no script
 * checks types, and a warning when another script does (CI may run it), also one of
 * the workspace root whose tsconfig.json reaches this package.
 *
 * A version behind `catalog:` is read from the workspace around the package. At the
 * root of a workspace where only the packages use Vite nothing can be checked: that
 * is exit 2, and the message names the packages.
 *
 * Not seen: options that another file, an assignment or a computed value
 * gives, and a type check or a build inside a program that a script starts.
 *
 * Exit codes:
 *   0  no error (warnings may be listed)
 *   1  at least one error, or with --strict at least one finding
 *   2  input error (no package.json, unreadable config or rules, bad argument, a
 *      workspace root whose packages have Vite and it does not)
 *
 * Needs: Bun. Rules: assets/vite/audit-rules.json (found relative to this
 * script, or given with --rules).
 */

import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { parseEnv } from "node:util";

import { blank, InputError, isRecord, isTestFile, readJson } from "../architecture/source.ts";
import { packagesWith, workspaceAround, workspaceAt, wrongFolder } from "./workspace.ts";
import type { Workspace } from "./workspace.ts";

type Severity = "error" | "warn";

interface Finding {
  readonly severity: Severity;
  readonly rule: string;
  readonly file: string;
  readonly line?: number;
  readonly message: string;
  readonly fix: string;
}

interface ConfigPattern {
  readonly id: string;
  readonly severity: Severity;
  readonly options: readonly string[];
  readonly value?: string;
  /** The first major of Vite that the rule holds for. */
  readonly since?: number;
  readonly message: string;
  readonly fix: string;
}

interface Rules {
  readonly minimumMajor: number;
  readonly configPatterns: readonly ConfigPattern[];
  readonly replacedPackages: readonly { readonly name: string; readonly use: string }[];
  readonly secretNamePattern: string;
  readonly maybeSecretNamePattern: string;
  readonly publicNamePattern: string;
  readonly forbiddenPublicFiles: string;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const USAGE = `Usage: bun vite-audit.ts [<dir>] [options]

Checks a Vite project against the rules of the topic vite. Reads files
only and changes nothing.

  --root <dir>    the project folder, also as <dir> (default: the current directory)
  --rules <file>  the rule list (default: assets/vite/audit-rules.json of the skill)
  --json          print the findings as JSON
  --strict        exit 1 on warnings too
  --help          print this text

Exit codes: 0 no error, 1 errors (or any finding with --strict), 2 input error.`;

interface Options {
  readonly root: string;
  readonly rulesPath: string;
  readonly json: boolean;
  readonly strict: boolean;
}

/** The project folder given without a name: one, and not next to --root. */
function onlyFolder(argv: readonly string[], folders: readonly string[]): string | undefined {
  const [folder] = folders;
  if (folder === undefined) return undefined;
  if (folders.length > 1 || argv.includes("--root"))
    throw new InputError(`one project folder, as <dir> or as --root <dir>, not both: ${folder}`);
  if (statSync(folder, { throwIfNoEntry: false })?.isFile() === true)
    throw new InputError(`${folder} is a file: give the project folder, vite-audit.ts <dir>`);
  return resolve(folder);
}

function parseArgs(argv: readonly string[]): Options | "help" {
  const folders: string[] = [];
  let root = process.cwd();
  let rulesPath = resolve(dirname(import.meta.path), "../../assets/vite/audit-rules.json");
  let json = false;
  let strict = false;
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    const next = (): string => {
      const value = argv[++index];
      if (value === undefined || value.startsWith("--"))
        throw new InputError(`${arg} needs a value`);
      return value;
    };
    if (arg === "--help" || arg === "-h") return "help";
    else if (arg === "--root") root = resolve(next());
    else if (arg === "--rules") rulesPath = resolve(next());
    else if (arg === "--json") json = true;
    else if (arg === "--strict") strict = true;
    else if (arg !== undefined && /^[^-]/.test(arg)) folders.push(arg);
    else throw new InputError(`unknown argument: ${arg}`);
  }
  root = onlyFolder(argv, folders) ?? root;
  return { root, rulesPath, json, strict };
}

/** The text of a file, or null when there is none. A file that cannot be read is an input error. */
function readText(path: string): string | null {
  if (!existsSync(path)) return null;
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    throw new InputError(`cannot read ${path}: ${messageOf(error)}`);
  }
}

function lineOf(text: string, offset: number): number {
  return text.slice(0, offset).split("\n").length;
}

const isStrings = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((entry) => typeof entry === "string");

function isConfigPattern(value: unknown): value is ConfigPattern {
  if (!isRecord(value)) return false;
  const { id, severity, options, value: pattern, since, message, fix } = value;
  return (
    typeof id === "string" &&
    (severity === "error" || severity === "warn") &&
    isStrings(options) &&
    (pattern === undefined || typeof pattern === "string") &&
    (since === undefined || typeof since === "number") &&
    typeof message === "string" &&
    typeof fix === "string"
  );
}

function isReplacedPackage(value: unknown): value is Rules["replacedPackages"][number] {
  return isRecord(value) && typeof value.name === "string" && typeof value.use === "string";
}

function isRules(value: unknown): value is Rules {
  return (
    isRecord(value) &&
    typeof value.minimumMajor === "number" &&
    Array.isArray(value.configPatterns) &&
    value.configPatterns.every(isConfigPattern) &&
    Array.isArray(value.replacedPackages) &&
    value.replacedPackages.every(isReplacedPackage) &&
    typeof value.secretNamePattern === "string" &&
    typeof value.maybeSecretNamePattern === "string" &&
    typeof value.publicNamePattern === "string" &&
    typeof value.forbiddenPublicFiles === "string"
  );
}

function loadRules(path: string): Rules {
  const text = readText(path);
  if (text === null) throw new InputError(`cannot read rules: ${path}`);
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (error) {
    throw new InputError(`rules file is not valid JSON: ${path}: ${messageOf(error)}`);
  }
  if (!isRules(data)) throw new InputError(`rules file has an unexpected shape: ${path}`);
  return data;
}

/**
 * The files under a folder. `enter` decides which folders below it are read,
 * `unread` hears of each folder that cannot be.
 */
function walk(
  dir: string,
  unread: (path: string) => void,
  enter: (path: string, name: string) => boolean,
): string[] {
  const files: string[] = [];
  const seen = new Set<string>();
  const stack = [dir];
  for (let current = stack.pop(); current !== undefined; current = stack.pop()) {
    const real = realpathSync(current);
    if (seen.has(real)) continue;
    seen.add(real);
    let names: string[] = [];
    try {
      names = readdirSync(current);
    } catch {
      unread(current);
    }
    for (const name of names) {
      const path = join(current, name);
      const stat = statSync(path, { throwIfNoEntry: false });
      if (stat?.isDirectory() === true) {
        if (enter(path, name)) stack.push(path);
      } else if (stat !== undefined) files.push(path);
    }
  }
  return files;
}

const gitignores = new Map<string, readonly string[]>();

function gitignoreOf(folder: string): readonly string[] {
  const known = gitignores.get(folder);
  if (known !== undefined) return known;
  const lines = (readText(join(folder, ".gitignore")) ?? "").split(/\r?\n/);
  gitignores.set(folder, lines);
  return lines;
}

/** Whether Git ignores a path, by the .gitignore files from the repository down to it. */
function isIgnored(path: string): boolean {
  const folders: string[] = [];
  for (let folder = dirname(path); ; folder = dirname(folder)) {
    folders.unshift(folder);
    if (existsSync(join(folder, ".git")) || dirname(folder) === folder) break;
  }
  let ignored = false;
  for (const folder of folders) {
    const parts = relative(folder, path).split(/[\\/]/);
    const above = parts.map((_, index) => parts.slice(0, index + 1).join("/"));
    for (const raw of gitignoreOf(folder)) {
      const [, not = "", body = ""] = /^(!?)(.*?)\s*$/.exec(raw) ?? [];
      if (body === "" || body.startsWith("#")) continue;
      const name = body.replace(/^\/|\/$/g, "");
      const glob = new Bun.Glob(/^\/|\/(?!$)/.test(body) ? name : `**/${name}`);
      const candidates = body.endsWith("/") ? above.slice(0, -1) : above;
      if (candidates.some((candidate) => glob.match(candidate))) ignored = not === "";
    }
  }
  return ignored;
}

/** The `package.json` of an installed package, as Node finds it: here or in a folder above. */
function installedPackage(from: string, path: string): string | null {
  const found = join(from, "node_modules", path);
  if (existsSync(found)) return found;
  return dirname(from) === from ? null : installedPackage(dirname(from), path);
}

interface Tsconfig {
  readonly raw: Record<string, unknown>;
  readonly compilerOptions: Record<string, unknown>;
}

/** Reads a tsconfig with what it extends. `problem` hears of each file that could not be read. */
function readTsconfig(path: string, problem: (path: string, why: string) => void): Tsconfig | null {
  const text = readText(path);
  let raw: unknown;
  try {
    raw = Bun.JSONC.parse((text ?? "").replace(/^\uFEFF/, ""));
  } catch {
    raw = null;
  }
  if (!isRecord(raw)) {
    problem(path, text === null ? "does not exist" : "could not be parsed");
    return null;
  }
  let result: Tsconfig = { raw, compilerOptions: {} };
  for (const parent of [raw.extends ?? []].flat()) {
    if (typeof parent !== "string") continue;
    const isPath = /^(\.|\/)/.test(parent);
    const names = isPath
      ? [parent, `${parent}.json`]
      : [parent, `${parent}.json`, `${parent}/tsconfig.json`];
    const target = names
      .map((name) =>
        isPath ? resolve(dirname(path), name) : installedPackage(dirname(path), name),
      )
      .find((file) => file !== null && statSync(file, { throwIfNoEntry: false })?.isFile());
    if (target === undefined || target === null) problem(path, `extends ${parent}, not found`);
    else {
      const base = readTsconfig(target, problem);
      if (base === null) continue;
      result = {
        raw: { ...result.raw, ...base.raw, ...raw },
        compilerOptions: { ...result.compilerOptions, ...base.compilerOptions },
      };
    }
  }
  const own = isRecord(raw.compilerOptions) ? raw.compilerOptions : {};
  return { raw: result.raw, compilerOptions: { ...result.compilerOptions, ...own } };
}

/** Every string in a value, at any depth: the versions of `overrides`. */
function stringsIn(value: unknown): string[] {
  if (typeof value === "string") return [value];
  return isRecord(value) ? Object.values(value).flatMap(stringsIn) : [];
}

/** Whether a range names versions of old majors only. */
function isOldRange(range: string, minimumMajor: number): boolean {
  const majors = range
    .replace(/^npm:.*@/, "")
    .split("||")
    .map((part) => /^\s*[~^=v]*(\d+)(?![\w-]*:)/.exec(part)?.[1]);
  return majors.every((major) => major !== undefined && Number(major) < minimumMajor);
}

/** The text of a value that is one string, also inside `resolve(__dirname, "x")`; otherwise null. */
function literalPath(value: string): string | null {
  const plain =
    /^(?:(?:path\.)?(?:resolve|join)\(\s*(?:(?:__dirname|import\.meta\.dirname|process\.cwd\(\))\s*,\s*)?|fileURLToPath\(\s*new URL\(\s*)?(["'`])([^"'`$]*)\1\s*(?:,\s*import\.meta\.url\s*\)\s*)?,?\s*\)?$/;
  return plain.exec(value)?.[2] ?? null;
}

/** An MPEG transport stream, the other kind of file that ends in .ts. */
function isVideoSegment(path: string): boolean {
  if (!path.endsWith(".ts")) return false;
  const bytes = readFileSync(path);
  return bytes[0] === 0x47 && (bytes.length <= 188 || bytes[188] === 0x47);
}

const API = "build|createServer|preview|createBuilder";

/** Whether a file imports a function of the Vite API that starts Vite. */
function startsVite(source: string): boolean {
  if (!/["'`]vite["'`]/.test(source)) return false;
  const code = blank(source);
  const text = blank(source, true);
  const calls = new RegExp(`\\.\\s*(${API})\\s*\\(|\\{[^{}]*\\b(${API})\\b[^{}]*\\}\\s*=`).test(
    code,
  );
  for (const match of text.matchAll(/\bimport\s+([^;"'`]*?)\s*from\s*["']vite["']/g)) {
    const clause = match[1] ?? "";
    if (!code.startsWith("import", match.index) || /^type\b/.test(clause)) continue;
    const names = /\{([^}]*)\}/.exec(clause)?.[1]?.split(",") ?? [];
    if (names.some((name) => new RegExp(`^\\s*(${API})\\b`).test(name))) return true;
    if (!clause.startsWith("{") && calls) return true;
  }
  const loaded = [...text.matchAll(/\b(import|require)\s*\(\s*["'`]vite["'`]\s*\)/g)];
  return calls && loaded.some(({ index, 0: call }) => code.startsWith(call.slice(0, 6), index));
}

// --- the text of a config --------------------------------------------------------
//
// Every key of an object with the object it stands in and the text of its value. It
// follows brackets and keys and is no parser of the language: a value that is the
// name of a variable of the same file is looked up once, any other stays text.

interface ConfigOption {
  readonly offset: number;
  /** The value as written, without comments. */
  readonly value: string;
  /** The same with the inside of strings blanked. */
  readonly code: string;
  /** Whether the object is the config itself, not a variable for a part of it. */
  readonly isTop: boolean;
  /** `key` at any place, `parent.key` directly in that option, `*.key` in an object without a name. */
  readonly matches: (path: string) => boolean;
}

interface ConfigText {
  readonly options: readonly ConfigOption[];
  /** A pattern for the expressions that hold the whole environment. */
  readonly wholeEnv: string;
}

interface Name {
  /** The option or the variable that an object belongs to. */
  readonly name: string | null;
  readonly isVariable: boolean;
}

interface Frame extends Name {
  readonly kind: "object" | "block" | "group";
  /** Inside the call of a function that is not one of Vite's: its options are not Vite's. */
  readonly isForeign: boolean;
  readonly isPlugin: boolean;
  /** What a bracket that opens here belongs to. */
  pending: Name;
  isKeyNext: boolean;
}

const NONE: Name = { name: null, isVariable: false };
const MEMBER =
  /(?:(?:async|get)\s+)?(?:([A-Za-z_$][\w$]*)|(["'])( *)\2|\[\s*(["'])( *)\4\s*\])\s*([:(,}])/y;
const DECLARATION = /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=;]+?)?=(?![=>])/y;
const STATEMENT = /(?:export|return|import|function|class|if|for|type|interface)\b/y;
/** What stands before a round bracket without passing its content to foreign code. */
const OWN_CALL =
  /^(defineConfig|defineProject|mergeConfig|Object\.assign|async|function|if|for|while|switch|catch|return|await|typeof|in|of|default)$/;

/** Where the value that starts at an offset ends. */
function endOfValue(code: string, start: number): number {
  let depth = 0;
  for (let index = start; index < code.length; index++) {
    const char = code.charAt(index);
    if ("([{".includes(char)) depth++;
    else if (")]}".includes(char) && --depth < 0) return index;
    else if (depth === 0 && (char === "," || char === ";")) return index;
    else if (
      depth === 0 &&
      char === "\n" &&
      /^\s*(const|let|var|export|return|import|function|if)\b/.test(code.slice(index, index + 200))
    )
      return index;
  }
  return code.length;
}

/** Without white space around it, `as const`, `satisfies X` and round brackets. */
function bare(value: string): string {
  const text = value.trim().replace(/\s+(as|satisfies)\s+[\w$.]+$/, "");
  return /^\([^()]*\)$/.test(text) ? bare(text.slice(1, -1)) : text;
}

const valueAt = (text: string, [start, end]: readonly [number, number]): string =>
  bare(text.slice(start, end));

function optionsOf(source: string): ConfigText {
  const code = blank(source);
  const text = blank(source, true);
  const declared = new Map<string, readonly [number, number]>();
  const found: { name: string; offset: number; range: readonly [number, number]; frame: Frame }[] =
    [];
  const stack: Frame[] = [];
  let top: Frame = {
    ...NONE,
    kind: "block",
    isForeign: false,
    isPlugin: false,
    pending: NONE,
    isKeyNext: false,
  };
  const matchAt = (pattern: RegExp, index: number): RegExpExecArray | null => {
    pattern.lastIndex = index;
    return pattern.exec(code);
  };

  for (let index = 0; index < code.length; index++) {
    const char = code.charAt(index);
    if (/\s/.test(char)) continue;
    if (top.kind === "object" && top.isKeyNext) {
      top.isKeyNext = false;
      if (code.startsWith("...", index)) {
        top.pending = top;
        index += 2;
        continue;
      }
      const member = matchAt(MEMBER, index);
      if (member !== null) {
        const [all, plain, , , , , end] = member;
        const close = index + all.length - 1;
        const name = plain ?? /(["'])(.*?)\1/.exec(text.slice(index, close))?.[2] ?? "";
        const start = end === ":" ? close + 1 : index;
        const stop = end === ":" ? endOfValue(code, start) : close;
        found.push({ name, offset: index, range: [start, stop], frame: top });
        top.pending = end === ":" ? { name, isVariable: false } : NONE;
        index = end === ":" ? close : close - 1;
        continue;
      }
    }
    if (top.kind === "block" && /[a-z]/.test(char) && !/[\w$.]/.test(code[index - 1] ?? "")) {
      const declaration = matchAt(DECLARATION, index);
      if (declaration !== null) {
        const name = declaration[1] ?? "";
        const start = index + declaration[0].length;
        declared.set(name, [start, endOfValue(code, start)]);
        top.pending = { name, isVariable: true };
        index = start - 1;
      } else if (matchAt(STATEMENT, index) !== null) top.pending = NONE;
    }
    if ("([{".includes(char)) {
      const before = code.slice(Math.max(0, index - 200), index).trimEnd();
      const callee = char === "(" ? /([\w$][\w$.]*)(<[^()]*>)?$/.exec(before)?.[1] : undefined;
      const isForeignCall = callee !== undefined && !OWN_CALL.test(callee);
      const kind =
        char !== "{" || /(\$|\b(import|export|const|let|var|type))$/.test(before)
          ? "group"
          : /(\)|=>|;|\b(else|try|finally|do))$/.test(before)
            ? "block"
            : "object";
      const owner = kind === "block" || isForeignCall ? NONE : top.pending;
      stack.push(top);
      top = {
        name: owner.name,
        isVariable: owner.isVariable,
        kind,
        isForeign: top.isForeign || isForeignCall,
        isPlugin: top.isPlugin || (isForeignCall && top.pending.name === "plugins"),
        pending: kind === "group" ? owner : NONE,
        isKeyNext: kind === "object",
      };
    } else if (")]}".includes(char)) top = stack.pop() ?? top;
    else if (char === "," && top.kind === "object") {
      top.pending = NONE;
      top.isKeyNext = true;
    } else if (char === ";" && top.kind === "block") top.pending = NONE;
  }

  const isExported = (name: string): boolean =>
    new RegExp(
      `(\\bexport\\s+default|\\breturn|\\b(?:defineConfig|mergeConfig)\\((?:[^()]*,)?)\\s*${name.replaceAll("$", "\\$")}(?![\\w$.])`,
    ).test(code);
  const options = found.map(({ name, offset, range, frame }): ConfigOption => {
    const variable = declared.get(valueAt(code, range)) ?? range;
    const isUnnamed = !frame.isForeign && (frame.name === null || frame.isVariable);
    return {
      offset,
      value: valueAt(text, variable),
      code: valueAt(code, variable),
      isTop: isUnnamed && (frame.name === null || isExported(frame.name)),
      matches(path) {
        const dot = path.lastIndexOf(".");
        const parent = path.slice(0, Math.max(dot, 0));
        if (frame.isPlugin || path.slice(dot + 1) !== name) return false;
        return parent === "" || (parent === "*" ? isUnnamed : frame.name === parent);
      },
    };
  });

  // An empty prefix gives every variable; loadEnv without one gives the public variables only.
  const whole = [
    "process\\.env",
    "loadEnv\\((?:[^()]|\\([^()]*\\))*,\\s*(?:\"\"|''|``)\\s*,?\\s*\\)",
  ];
  for (const [name, range] of declared) {
    const isWhole = new RegExp(
      `(^|^\\{(?:.*[,\\s])?\\.\\.\\.\\s*)(${whole.join("|")})\\s*([,}]|$)`,
      "s",
    );
    if (isWhole.test(valueAt(code, range)))
      whole.push(`(?<![\\w$.])${name.replaceAll("$", "\\$")}`);
  }
  return { options, wholeEnv: whole.join("|") };
}

/** Whether the value is an object or a list whose own entries all stand in the text. */
function isWrittenOut({ code }: ConfigOption): boolean {
  if (!/^[{[]/.test(code)) return false;
  // A spread, a computed key, or in a list anything but an object.
  const hidden = code.startsWith("{") ? /^\s*(\.\.\.|\[\s*[A-Za-z_$])/ : /^\s*[^\s{\]]/;
  for (let index = 1; index < code.length; index = endOfValue(code, index) + 1)
    if (hidden.test(code.slice(index))) return false;
  return true;
}

/** The `find` of each entry of an alias list: a string, a regular expression, or null for any other. */
function findsOf({ value, code }: ConfigOption): (string | RegExp | null)[] {
  if (value.length !== code.length) return [null];
  return [...code.matchAll(/(?<![\w$.])find\s*:/g)].map(({ index, 0: key }) => {
    const start = index + key.length;
    const find = value.slice(start, endOfValue(code, start)).trim();
    const [, text] = /^(["'`])([^"'`$]*)\1$/.exec(find)?.slice(1) ?? [];
    if (text !== undefined) return text;
    const [, body, flags = ""] = /^\/(.+)\/([a-z]*)$/s.exec(find) ?? [];
    try {
      // `g` and `y` keep a position between two tests.
      return body === undefined ? null : new RegExp(body, flags.replace(/[gy]/g, ""));
    } catch {
      return null;
    }
  });
}

// --- the scripts of package.json -------------------------------------------------
//
// It knows the operators of a shell, scripts that run other scripts, and the usual
// runners. It does not look into programs that a script starts.

type Scripts = Readonly<Record<string, string>>;
type Command = readonly string[];

interface Chain {
  /** Commands joined with `&&`: each one runs only after the one before it passed. */
  readonly commands: readonly Command[];
  /** The operator after the last one, or "" at the end. */
  readonly next: string;
}

const TOKEN = /"((?:\\.|[^"\\])*)"|'([^']*)'|&&|\|\||[;&|\n()]|[^\s"';&|()]+/g;
const REDIRECTION = /&>>?\s*\S+|\d*>&\d|\d*>>?\s*[^\s;&|]+/g;
/** `tsc || exit 1; vite build` stops like `tsc && vite build`. */
const EXIT_ON_FAILURE = /\|\|\s*exit\s+[1-9]\d*\s*(;|&&|$)/g;

function chainsOf(body: string): Chain[] {
  const chains: Chain[] = [];
  let commands: Command[] = [];
  let words: string[] = [];
  const endCommand = (): void => {
    if (words.length > 0) commands.push(words);
    words = [];
  };
  const endChain = (next: string): void => {
    endCommand();
    if (commands.length > 0) chains.push({ commands, next });
    commands = [];
  };
  const text = body.replace(EXIT_ON_FAILURE, "&&").replace(REDIRECTION, " ");
  for (const [token, double, single] of text.matchAll(TOKEN)) {
    const quoted = double ?? single;
    if (quoted !== undefined) words.push(quoted.replaceAll('\\"', '"'));
    else if (token === "&&") endCommand();
    else if (/^(\|\||[;&|\n])$/.test(token)) endChain(token);
    else if (token !== "(" && token !== ")") words.push(token);
  }
  endChain("");
  return chains;
}

/** The commands of a script that run in the folder of the package, also those in quotes. */
function commandsOf(body: string): Command[] {
  const all = chainsOf(body).flatMap((chain) => chain.commands);
  const left = all.findIndex(([first]) => first === "cd");
  return (left === -1 ? all : all.slice(0, left)).flatMap((command) => [
    command,
    ...(command[0] === "echo"
      ? []
      : command.filter((word) => /\s/.test(word)).flatMap((word) => commandsOf(word))),
  ]);
}

const ONLY_PRINTS = /^(--help|-h|--version|-v|--init|--showConfig|--listFilesOnly)$/;
const TSC = /(^|\/)(tsc|vue-tsc|tsgo)$/;
const VITE = /(^|\/)vite(\.js)?$/;
const TAKES_A_VALUE =
  /^(--(outDir|mode|config|configLoader|base|assetsDir|logLevel|port|ssr|filter)|-[mcld])$/;

function isViteBuild(command: Command): boolean {
  const args = command.slice(command.findIndex((word) => VITE.test(word)) + 1);
  return (
    command.some((word) => VITE.test(word)) &&
    !args.some((word) => ONLY_PRINTS.test(word)) &&
    args.some((word, index) => word === "build" && !TAKES_A_VALUE.test(args[index - 1] ?? ""))
  );
}

/** Whether the command itself is Vite, not a filter or a task that names it. */
const isViteCommand = (command: Command): boolean =>
  VITE.test(
    command.find((word) => !/^(\w+=.*|cross-env|env|npx|bunx|bun|--bun|-y)$/.test(word)) ?? "",
  );

function isTypecheck(command: Command): boolean {
  if (command.some((word) => ONLY_PRINTS.test(word))) return false;
  const text = command.join(" ");
  return (
    command.some((word) => TSC.test(word) || /(^|\/)svelte-check$/.test(word)) ||
    /(^|[ /])(bunx? (-\S+ )*check|astro check|nuxi? typecheck)( |$)/.test(text)
  );
}

/** Whether tsc runs on the tsconfig.json of the root alone, so that `references` are not followed. */
function checksNoFile(command: Command): boolean {
  const at = command.findIndex((word) => TSC.test(word));
  if (at === -1) return false;
  const args = command.slice(at + 1);
  if (args.some((word) => ONLY_PRINTS.test(word) || /^(-b|--build)$/.test(word))) return false;
  if (args.some((word) => /\.[cm]?tsx?$/.test(word))) return false;
  const project = args.findIndex((word) => /^(-p|--project)$/.test(word));
  return project === -1 || /^(\.\/?)?(tsconfig\.json)?$/.test(args[project + 1] ?? "");
}

interface Outcome {
  /** A failed type check makes the script fail. */
  readonly checks: boolean;
  readonly builds: boolean;
  /** It builds, and no type check can stop that or make the script fail. */
  readonly isUnchecked: boolean;
}

const NOTHING: Outcome = { checks: false, builds: false, isUnchecked: false };
const CHECK_NAME =
  /^(type-?check(ing)?|check[-:]?types?|check[-:]ts|types?|tsc|lint[-:]types)(:.*)?$/i;
const PARALLEL = /^(run-[sp]|npm-run-all2?|concurrently|conc)$/;
const OTHER_PACKAGES = /^(-r|--recursive|--filter|-F|--workspaces?|-ws?)(=|$)/;

/** All of these must pass, whatever their order. */
function allOf(outcomes: readonly Outcome[]): Outcome {
  const checks = outcomes.some((outcome) => outcome.checks);
  return {
    checks,
    builds: outcomes.some((outcome) => outcome.builds),
    isUnchecked: !checks && outcomes.some((outcome) => outcome.isUnchecked),
  };
}

function outcomeOfCommand(command: Command, scripts: Scripts, seen: readonly string[]): Outcome {
  const checks = { ...NOTHING, checks: true };
  if (isViteBuild(command)) return { checks: false, builds: true, isUnchecked: true };
  const at = command.findIndex((word) => !/^(\w+=.*|cross-env|env|npx|bunx)$/.test(word));
  const [program = "", ...args] = command.slice(at);
  const names = args.filter((word) => !word.startsWith("-") && word !== "run");
  if (PARALLEL.test(program)) {
    return allOf(
      names.flatMap((word) => {
        const name = word.replace(/^(npm|bun|pnpm|yarn):/, "").split(" ")[0] ?? "";
        const glob = new Bun.Glob(name.replaceAll(":", "/"));
        const own = Object.keys(scripts).filter((key) => glob.match(key.replaceAll(":", "/")));
        return own.length > 0
          ? own.map((key) => outcomeOfScript(key, scripts, seen))
          : [outcomeOf(word, scripts, seen)];
      }),
    );
  }
  if (/^(bun|npm|pnpm|yarn)$/.test(program)) {
    const isBuiltIn = program === "bun" && names[0] === "check" && !args.includes("run");
    const own = args.some((word) => OTHER_PACKAGES.test(word))
      ? undefined
      : names.find((word) => scripts[word] !== undefined);
    if (own !== undefined && !isBuiltIn) return outcomeOfScript(own, scripts, seen);
  }
  const runsTasks = /^(bun|npm|pnpm|yarn|turbo|nx|lerna|moon|make|just|task)$/.test(program);
  if (isTypecheck(command) || (runsTasks && names.some((word) => CHECK_NAME.test(word))))
    return checks;
  return NOTHING;
}

function outcomeOf(body: string, scripts: Scripts, seen: readonly string[]): Outcome {
  let last = NOTHING;
  let builds = false;
  let isUnchecked = false;
  for (const { commands, next } of chainsOf(body)) {
    const outcome = allOf(commands.map((command) => outcomeOfCommand(command, scripts, seen)));
    const isLost = next === "||";
    last = isLost ? { ...outcome, checks: false } : outcome;
    builds ||= outcome.builds;
    isUnchecked ||= outcome.isUnchecked || (isLost && outcome.builds);
  }
  return { checks: last.checks, builds, isUnchecked };
}

function outcomeOfScript(name: string, scripts: Scripts, seen: readonly string[]): Outcome {
  if (seen.includes(name)) return NOTHING;
  return allOf(
    [`pre${name}`, name].map((key) => outcomeOf(scripts[key] ?? "", scripts, [...seen, name])),
  );
}

/** Code whose types come from vite/client: import.meta.env and imports of styles and assets. */
const USES_CLIENT_TYPES =
  /\bimport\s*\.\s*meta\s*\.\s*(?:env|hot|glob)\b|\b(?:from|import)\s*\(?\s*["'][^"'\n]+(?:\.(?:css|scss|sass|less|styl|svg|png|jpe?g|gif|webp|avif|ico|woff2?|mp4|webm|mp3|wasm)|\?(?:raw|url|inline|worker|sharedworker)\b[^"'\n]*)["']/g;
/** The reference, or declarations that the project wrote for itself. */
const GIVES_CLIENT_TYPES =
  /reference\s+types=["'][\w-]+\/client["']|\binterface\s+ImportMeta\b|\bdeclare\s+module\s+["']\*\.css["']/;

const TYPE_CHECKERS = /(?:^|\/)(?:tsc|tsgo|vue-tsc|svelte-check)$/;

/** Whether a script of the project checks types, even one that no build calls. */
const checksTypes = (scripts: Scripts): boolean =>
  Object.keys(scripts).some((name) => outcomeOfScript(name, scripts, []).checks) ||
  Object.values(scripts).some((body) =>
    commandsOf(body).some((command) => command.some((word) => TYPE_CHECKERS.test(word))),
  );

/** The script that builds with Vite, when no type check can stop it. */
function uncheckedBuild(scripts: Scripts): string | undefined {
  const outcome = (name: string): Outcome => outcomeOfScript(name, scripts, []);
  const name =
    scripts["build"] === undefined
      ? Object.keys(scripts).find((key) => outcome(key).builds)
      : "build";
  return name !== undefined && outcome(name).isUnchecked ? name : undefined;
}

const plainPattern = (pattern: string): string => pattern.replace(/^\.\//, "").replace(/\/+$/, "");
const isUnder = (inner: string, outer: string): boolean =>
  outer === "" || inner === outer || inner.startsWith(`${outer}/`);

/** Whether a tsconfig above a package compiles the files of the package itself. */
function includes({ raw }: Tsconfig, folder: string, target: string): boolean {
  const path = relative(folder, target).split("\\").join("/");
  if (path.startsWith("..")) return false;
  const parts = path.split("/");
  const above = parts.map((_, index) => parts.slice(0, index + 1).join("/"));
  const excluded = isStrings(raw.exclude) ? raw.exclude.map(plainPattern) : [];
  if (excluded.some((pattern) => above.some((part) => new Bun.Glob(pattern).match(part))))
    return false;
  if (!isStrings(raw.include)) return raw.files === undefined;
  return raw.include.map(plainPattern).some((pattern) => {
    // `apps/*/src` is compared as far as the package goes: `apps/*`.
    const words = pattern.split("/");
    const deep = words.indexOf("**");
    if (deep !== -1 && deep <= parts.length)
      return new Bun.Glob([...words.slice(0, deep), "**"].join("/")).match(`${path}/x`);
    return words.length < parts.length
      ? isUnder(path, pattern)
      : new Bun.Glob(words.slice(0, parts.length).join("/")).match(path);
  });
}

/** Whether a type check that starts at these projects reaches the files of a package. */
function reaches(projects: readonly string[], followsReferences: boolean, target: string): boolean {
  const waiting = [...projects];
  const seen = new Set<string>();
  for (let path = waiting.pop(); path !== undefined; path = waiting.pop()) {
    const file = path.endsWith(".json") ? path : join(path, "tsconfig.json");
    if (seen.has(file) || !existsSync(file)) continue;
    seen.add(file);
    const folder = dirname(file);
    const tsconfig = readTsconfig(file, () => {});
    if (tsconfig === null) continue;
    const isEmpty = Array.isArray(tsconfig.raw.files) && tsconfig.raw.files.length === 0;
    const isInside = !relative(target, folder).startsWith("..");
    if (isInside && !(isEmpty && !isStrings(tsconfig.raw.include))) return true;
    if (!isInside && includes(tsconfig, folder, target)) return true;
    const { references } = tsconfig.raw;
    if (!followsReferences || !Array.isArray(references)) continue;
    for (const item of references)
      if (isRecord(item) && typeof item.path === "string") waiting.push(resolve(folder, item.path));
  }
  return false;
}

/**
 * The script of the workspace root that checks the types of a package. A script that
 * only starts the scripts of the packages (`turbo run typecheck`) does not count: this
 * package has none.
 */
function checkedFromRoot({ root }: Workspace, target: string): string | undefined {
  const manifest = readJson(join(root, "package.json"));
  const scripts = isRecord(manifest.scripts) ? manifest.scripts : {};
  return Object.entries(scripts).find(
    ([, body]) =>
      typeof body === "string" &&
      commandsOf(body).some((command) => {
        if (!isTypecheck(command)) return false;
        const at = command.findIndex((word) => TSC.test(word));
        const before = at === -1 ? command : command.slice(0, at);
        if (before.some((word) => /^(-r|--recursive|--workspaces|-ws)$/.test(word)))
          return existsSync(join(target, "tsconfig.json"));
        if (before.some((word) => OTHER_PACKAGES.test(word) || word.startsWith("--cwd")))
          return false;
        const args = at === -1 ? [] : command.slice(at + 1);
        if (args.some((word) => /\.[cm]?tsx?$/.test(word))) return false;
        const isBuild = args.some((word) => /^(-b|--build)$/.test(word));
        const named = args
          .filter((word, index) => isBuild || /^(-p|--project)$/.test(args[index - 1] ?? ""))
          .filter((word) => !word.startsWith("-") && existsSync(join(root, word)))
          .map((word) => join(root, word));
        return reaches(named.length > 0 ? named : [root], at === -1 || isBuild, target);
      }),
  )?.[0];
}

// --- the audit -------------------------------------------------------------------

function audit(options: Options, rules: Rules): Finding[] {
  const { root } = options;
  const findings: Finding[] = [];
  const add = (finding: Finding): void => {
    findings.push(finding);
  };
  const rel = (path: string): string => relative(root, path).split("\\").join("/") || ".";

  const unread = (path: string): void =>
    add({
      severity: "warn",
      rule: "not-checked",
      file: rel(path),
      message: "this folder cannot be read, so its files were not checked",
      fix: "Run the audit as a user who may read it",
    });

  // package.json -------------------------------------------------------------
  const pkgPath = join(root, "package.json");
  const pkgText = readText(pkgPath);
  if (pkgText === null) throw new InputError(`no package.json in ${root}`);
  let pkg: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(pkgText);
    if (!isRecord(parsed)) throw new Error("not an object");
    pkg = parsed;
  } catch (error) {
    throw new InputError(`package.json is not valid JSON: ${messageOf(error)}`);
  }
  const stringsOf = (field: string): Record<string, string> =>
    Object.fromEntries(
      Object.entries(isRecord(pkg[field]) ? pkg[field] : {}).filter(
        (entry): entry is [string, string] => typeof entry[1] === "string",
      ),
    );
  const workspace = workspaceAround(root);
  const rangesOf = (field: string): Record<string, string> =>
    Object.fromEntries(
      Object.entries(stringsOf(field)).map(([name, range]) => [
        name,
        workspace?.rangeOf(name, range) ?? range,
      ]),
    );
  const installs = {
    ...rangesOf("dependencies"),
    ...rangesOf("optionalDependencies"),
    ...rangesOf("devDependencies"),
  };
  const deps = { ...rangesOf("peerDependencies"), ...installs };
  const scripts = stringsOf("scripts");

  const own = workspaceAt(root);
  const inPackages = own === undefined ? [] : packagesWith(own, ["vite", "vite-plus"]);

  if (deps.vite === undefined && deps["vite-plus"] !== undefined) {
    add({
      severity: "warn",
      rule: "not-checked",
      file: "package.json",
      message: "Vite+ brings its own Vite, whose version is not listed here",
      fix: "Compare the release notes of vite-plus with references/vite/upgrading.md",
    });
  } else if (deps.vite === undefined) {
    // A root with a config, or a script that starts Vite, uses it without naming it.
    const startsHere =
      readdirSync(root).some((name) => /^vite\.config.*\.[cm]?[jt]s$/.test(name)) ||
      Object.values(scripts).flatMap(commandsOf).some(isViteCommand);
    if (own !== undefined && inPackages.length > 0 && !startsHere)
      throw wrongFolder("vite-audit.ts", "Vite", own, inPackages);
    add({
      severity: "error",
      rule: "vite-missing",
      file: "package.json",
      message: "vite is not a dependency of this package",
      fix: "bun add -d vite",
    });
    return findings;
  }
  let isOld = false;
  const range = installs.vite;
  /** Another package under the name vite: its version says nothing about Vite. */
  const standIn = /^npm:(?!(?:rolldown-)?vite(?:@|$))(@?[^@]+)/.exec(range ?? "")?.[1];
  const installedPath = installedPackage(root, "vite/package.json");
  if (standIn !== undefined) {
    add({
      severity: "warn",
      rule: "not-checked",
      file: "package.json",
      message: `${standIn} is installed under the name vite, so the version of Vite is not known`,
      fix: "Compare the release notes of that package with references/vite/upgrading.md",
    });
  } else if (installedPath !== null) {
    let installed: unknown;
    try {
      installed = JSON.parse(readText(installedPath) ?? "");
    } catch (error) {
      throw new InputError(`${rel(installedPath)} is not valid JSON: ${messageOf(error)}`);
    }
    const field = isRecord(installed) ? installed.version : undefined;
    const version = typeof field === "string" ? field : "";
    if (Number.parseInt(version, 10) < rules.minimumMajor) {
      isOld = true;
      add({
        severity: "warn",
        rule: "vite-old-major",
        file: rel(dirname(installedPath)),
        message: `installed Vite ${version} is older than major ${rules.minimumMajor}`,
        fix: "Upgrade one major at a time (references/vite/upgrading.md)",
      });
    }
  } else if (range !== undefined && isOldRange(range, rules.minimumMajor)) {
    isOld = true;
    add({
      severity: "warn",
      rule: "vite-old-major",
      file: "package.json",
      message: `the range ${range} installs a Vite older than major ${rules.minimumMajor}`,
      fix: "Upgrade one major at a time (references/vite/upgrading.md)",
    });
  } else if (range !== undefined && /^(catalog|workspace|file|link|git|https?):/.test(range)) {
    add({
      severity: "warn",
      rule: "not-checked",
      file: "package.json",
      message: `Vite is not installed and "${range}" does not name its version`,
      fix: "Install the packages, then run the audit again",
    });
  }
  const isWide =
    range !== undefined &&
    (/^(\^|[*x]|latest$|next$|beta$|~?\d+(\.[*x])*$)|[<>]|\s-\s|\|\|/.test(range.trim()) ||
      range.trim() === "");
  if (isWide) {
    add({
      severity: "warn",
      rule: "vite-caret-range",
      file: "package.json",
      message: `vite range "${range}" lets a new minor (with possible type changes) arrive with any install`,
      fix: "Pin the minor: ~x.y.z",
    });
  }
  const aliased = [
    ...Object.values(deps),
    ...stringsIn(pkg.overrides),
    ...stringsIn(pkg.resolutions),
    ...stringsIn(isRecord(pkg.pnpm) ? pkg.pnpm.overrides : undefined),
  ].flatMap((value) => /^npm:(@?[^@]+)/.exec(value)?.[1] ?? []);
  for (const replaced of rules.replacedPackages) {
    // The alias is the way to leave on any major; the others came with Vite 8.
    if (isOld && replaced.name !== "rolldown-vite") continue;
    if (deps[replaced.name] !== undefined || aliased.includes(replaced.name)) {
      add({
        severity: "warn",
        rule: "replaced-package",
        file: "package.json",
        message: `${replaced.name} is not needed with Vite 8`,
        fix: replaced.use,
      });
    }
  }

  // Config files -----------------------------------------------------------------
  const rootFiles = readdirSync(root);
  const commands = new Map(
    Object.entries(scripts).map(([name, body]) => [name, commandsOf(body)] as const),
  );
  const named = [...commands.values()].flat().flatMap((command) => {
    const at = command.findIndex((word) => /^(--config|-c)(=|$)/.test(word));
    if (at === -1 || !command.some((word) => /(^|\/)vite(\.js)?$/.test(word))) return [];
    return [command[at]?.split("=")[1] ?? command[at + 1] ?? ""];
  });
  /** The order in which Vite looks for its config; it uses the first one. */
  const defaults = ["js", "mjs", "ts", "cjs", "mts", "cts"].map((end) => `vite.config.${end}`);
  const configNames = new Set(
    [
      ...defaults.filter((name) => rootFiles.includes(name)),
      ...rootFiles.filter(
        (name) => /^vite\.config.*\.[cm]?[jt]s$/.test(name) && !name.includes(".timestamp-"),
      ),
      ...named,
    ].map((name) => rel(resolve(root, name))),
  );
  let config: readonly ConfigOption[] = [];
  let configName: string | undefined;
  for (const name of configNames) {
    const text = readText(join(root, name));
    if (text === null) {
      add({
        severity: "warn",
        rule: "not-checked",
        file: "package.json",
        message: `a script names the config ${name}, which does not exist here`,
        fix: "Correct the path of --config",
      });
      continue;
    }
    const found = optionsOf(text);
    if (configName === undefined) {
      configName = name;
      config = found.options;
    }
    if (!/\.[cm]?ts$/.test(name)) {
      add({
        severity: "warn",
        rule: "config-not-typescript",
        file: name,
        message: "the config is not TypeScript, so unknown options are not caught",
        fix: "Rename to vite.config.ts and include it in tsconfig.node.json",
      });
    }
    for (const rule of rules.configPatterns) {
      if (isOld && (rule.since ?? 0) >= rules.minimumMajor) continue;
      const source = (rule.value ?? "").replaceAll("WHOLE_ENV", `(${found.wholeEnv})`);
      const pattern = new RegExp(source, "s");
      for (const option of found.options) {
        if (!rule.options.some((path) => option.matches(path))) continue;
        // The value of `define` is searched inside, without the text of its strings.
        if (!pattern.test(source === rule.value ? option.value : `:${option.code}`)) continue;
        add({
          severity: rule.severity,
          rule: rule.id,
          file: name,
          line: lineOf(text, option.offset),
          message: rule.message,
          fix: rule.fix,
        });
      }
    }
  }
  if (configName === undefined && !rootFiles.includes("index.html") && inPackages.length > 0) {
    add({
      severity: "warn",
      rule: "not-checked",
      file: "package.json",
      message: `Vite is used in the packages of this workspace, which were not checked: ${inPackages.join(", ")}`,
      fix: "Run the audit with --root for each package",
    });
  }
  /** The value of an option; `*.x` is an option of the config itself. */
  const valueOf = (path: string): string | undefined =>
    config.find((option) => option.matches(path) && (option.isTop || !path.startsWith("*")))?.value;
  /** A folder option: its path, null when it is switched off, undefined when it cannot be read. */
  const folder = (option: string, base: string, fallback: string): string | null | undefined => {
    const value = valueOf(option);
    if (value === undefined) return resolve(base, fallback);
    if (value === "false" || /^(["'`])\1$/.test(value)) return null;
    const path = literalPath(value);
    if (path !== null) return resolve(base, path);
    add({
      severity: "warn",
      rule: "not-checked",
      file: configName ?? "vite.config.ts",
      message: `${option} is not a plain string, so that folder was not checked`,
      fix: "Write the path as a string, or check the folder by hand",
    });
    return undefined;
  };
  const viteRoot = folder("*.root", root, ".") ?? root;

  // Type check in the build ------------------------------------------------------
  const buildName = uncheckedBuild(scripts);
  if (buildName !== undefined) {
    const above =
      workspace === undefined || workspace.root === root
        ? undefined
        : checkedFromRoot(workspace, root);
    const isChecked = checksTypes(scripts) || above !== undefined;
    const note =
      above === undefined
        ? "Vite never checks types"
        : `script "${above}" of the workspace root checks this package, but a build of this package alone does not run it`;
    add({
      severity: isChecked ? "warn" : "error",
      rule: "build-without-typecheck",
      file: "package.json",
      message: `script "${buildName}" runs vite build without a type check that stops it; ${note}`,
      fix: '"build": "bun run typecheck && vite build" with "typecheck": "bun check"',
    });
  }

  // tsconfig files ----------------------------------------------------------------
  const problems = new Map<string, string>();
  const readConfig = (path: string): Tsconfig | null =>
    readTsconfig(path, (file, why) => problems.set(rel(file), why));
  const rootTsconfig = existsSync(join(root, "tsconfig.json"))
    ? (readConfig(join(root, "tsconfig.json"))?.raw ?? null)
    : null;
  const references = Array.isArray(rootTsconfig?.references) ? rootTsconfig.references : null;
  const isSolution =
    Array.isArray(rootTsconfig?.files) && rootTsconfig.files.length === 0 && references !== null;
  if (isSolution) {
    for (const [name, list] of commands) {
      for (const command of list.filter(checksNoFile)) {
        add({
          severity: "error",
          rule: "typecheck-checks-nothing",
          file: "package.json",
          message: `script "${name}" runs "${command.join(" ")}" at a root tsconfig with "files": [] and references; it checks no file and exits 0`,
          fix: "bun check, or tsc -b",
        });
      }
    }
  }
  const tsconfigPaths = new Set(
    rootFiles
      .filter((name) => /^tsconfig(\..+)?\.json$/.test(name))
      .map((name) => join(root, name)),
  );
  for (const ref of references ?? []) {
    if (!isRecord(ref) || typeof ref.path !== "string") continue;
    const path = join(root, ref.path);
    const file = path.endsWith(".json") ? path : join(path, "tsconfig.json");
    // The compiler itself reports a reference to nothing.
    if (existsSync(file)) tsconfigPaths.add(file);
  }
  /** With Vite+ a package may only run tests: it is an app when it has a config or a page. */
  const startsHere = configName !== undefined || rootFiles.includes("index.html");
  let clientTypesFound = false;
  const pathKeys = new Set<string>();
  for (const path of tsconfigPaths) {
    const before = problems.size;
    const tsconfig = readConfig(path);
    const isWhole = problems.size === before && !problems.has(rel(path));
    if (tsconfig === null) {
      clientTypesFound = true;
      continue;
    }
    const { raw, compilerOptions } = tsconfig;
    if (isRecord(compilerOptions.paths))
      for (const key of Object.keys(compilerOptions.paths)) pathKeys.add(key);
    // What a base that was not found sets is unknown, so nothing is said about it.
    if (
      !isWhole ||
      (isStrings(compilerOptions.types) &&
        compilerOptions.types.some((name) => /^[\w-]+\/client$/.test(name)))
    )
      clientTypesFound = true;
    const isClient =
      (deps.vite !== undefined || startsHere) &&
      isStrings(raw.include) &&
      raw.include.some((entry) => /^(\.\/)?src(\/|$)/.test(entry)) &&
      isWhole;
    const { isolatedModules, verbatimModuleSyntax } = compilerOptions;
    if (isClient && isolatedModules !== true && verbatimModuleSyntax !== true) {
      add({
        severity: "error",
        rule: "not-isolated",
        file: rel(path),
        message:
          "neither isolatedModules nor verbatimModuleSyntax is set; Vite compiles each file alone",
        fix: "Set both to true",
      });
    }
  }
  // Every config that extends one missing package has one cause: it is said once.
  const causes = Map.groupBy(problems, ([, why]) => why);
  for (const [why, files] of causes) {
    const [file = ""] = files[0] ?? [];
    const more = files.length > 1 ? ` (and ${files.length - 1} more files)` : "";
    add({
      severity: "warn",
      rule: "tsconfig-unreadable",
      file,
      message: `${file}${more}: ${why}, so the options were not checked`,
      fix: "Fix the file, or install the packages first",
    });
  }
  const srcDir = join(root, "src");
  let needsClientTypes = false;
  if (!clientTypesFound && tsconfigPaths.size > 0 && existsSync(srcDir)) {
    for (const file of walk(srcDir, unread, () => true)) {
      if (!/\.[cm]?tsx?$/.test(file)) continue;
      const text = readText(file) ?? "";
      if (GIVES_CLIENT_TYPES.test(text)) clientTypesFound = true;
      if (needsClientTypes || isTestFile(rel(file))) continue;
      const code = blank(text, false, file);
      needsClientTypes = [...blank(text, true, file).matchAll(USES_CLIENT_TYPES)].some(
        ({ index }) => /^(?:import|from)/.test(code.slice(index, index + 6)),
      );
    }
  }
  if (needsClientTypes && !clientTypesFound) {
    add({
      severity: "error",
      rule: "no-vite-client-types",
      file: "tsconfig",
      message:
        "no tsconfig lists vite/client in types and no file under src references it; asset and CSS imports do not type check",
      fix: 'Add "vite/client" to "types" of the app tsconfig',
    });
  }
  // An alias or a plugin in the config, or the imports of package.json, can do the same work.
  const resolveOption = config.find((option) => option.matches("*.resolve") && option.isTop);
  const aliasOption =
    config.find((option) => option.matches("resolve.alias")) ??
    (/\balias\b/.test(resolveOption?.code ?? "") ? resolveOption : undefined);
  const alias = aliasOption?.value ?? "";
  const finds = aliasOption === undefined ? [] : findsOf(aliasOption);
  const imports = isRecord(pkg.imports) ? pkg.imports : {};
  const isMapped = (key: string): boolean => {
    if (key in imports) return true;
    const name = key.replace(/\/?\*$/, "");
    const example = key.replace("*", "x");
    return (
      finds.some((find) => find instanceof RegExp && find.test(example)) ||
      ["'", '"', "`"].some((quote) => alias.includes(`${quote}${name}`)) ||
      new RegExp(`(?<![\\w$])${name.replaceAll(/[^\w]/g, "\\$&")}\\/?["'\`]?\\s*:`).test(alias)
    );
  };
  const isAliasRead =
    !finds.includes(null) &&
    [resolveOption, aliasOption].every((option) => option === undefined || isWrittenOut(option));
  if (
    pathKeys.size > 0 &&
    !isOld &&
    deps["vite-tsconfig-paths"] === undefined &&
    ![...pathKeys].every(isMapped) &&
    valueOf("tsconfigPaths") !== "true"
  ) {
    if (!isAliasRead)
      add({
        severity: "warn",
        rule: "not-checked",
        file: configName ?? "vite.config.ts",
        message:
          "tsconfig has paths, and resolve or resolve.alias is not written out here, so it is not known whether they match",
        fix: "Compare the aliases with paths by hand, or set resolve.tsconfigPaths: true",
      });
    else
      add({
        severity: "warn",
        rule: "paths-without-option",
        file: configName ?? "vite.config.ts",
        message:
          "tsconfig has paths but resolve.tsconfigPaths is not true; in Vite 8.4 the build resolves them and the dev server does not",
        fix: "resolve.tsconfigPaths: true, or package.json imports",
      });
  }

  // .gitignore, env files, public/ ------------------------------------------------------
  const envDir = folder("*.envDir", viteRoot, ".");
  if (typeof envDir === "string") {
    const envFiles = existsSync(envDir)
      ? readdirSync(envDir).filter((name) => /^\.env(\..+)?$/.test(name))
      : [];
    const locals = envFiles.filter((name) => name.endsWith(".local"));
    if ([".env.local", ...locals].some((name) => !isIgnored(join(envDir, name)))) {
      add({
        severity: locals.length > 0 ? "error" : "warn",
        rule: "gitignore-local",
        file: ".gitignore",
        message:
          locals.length > 0
            ? "a .env*.local file exists and .gitignore does not ignore *.local"
            : ".gitignore does not ignore *.local",
        fix: "Add *.local to .gitignore",
      });
    }
    const written = valueOf("envPrefix") ?? '"VITE_"';
    const prefixes = /^(["'`][^"'`$]*["'`]|\[[^$(]*\])$/s.test(written)
      ? [...written.matchAll(/["'`]([^"'`]+)["'`]/g)].map((match) => match[1] ?? "")
      : [];
    if (prefixes.length === 0) {
      add({
        severity: "warn",
        rule: "not-checked",
        file: configName ?? "vite.config.ts",
        message: "envPrefix is not a plain string, so the public variables were not checked",
        fix: "Write the prefixes as strings",
      });
    }
    const secretName = new RegExp(rules.secretNamePattern, "i");
    const publicName = new RegExp(rules.publicNamePattern, "i");
    const maybeSecretName = new RegExp(rules.maybeSecretNamePattern, "i");
    for (const name of envFiles) {
      for (const key of Object.keys(parseEnv(readText(join(envDir, name)) ?? ""))) {
        const prefix = prefixes.find((start) => key.startsWith(start));
        if (prefix === undefined) continue;
        const rest = key.slice(prefix.length);
        if (publicName.test(rest)) continue;
        const isSecret = secretName.test(rest);
        if (!isSecret && !maybeSecretName.test(rest)) continue;
        add({
          severity: isSecret ? "error" : "warn",
          rule: "public-secret-name",
          file: rel(join(envDir, name)),
          message: `${key} is public (prefix ${prefix}) but its name ${isSecret ? "says" : "may say"} it is a secret; its value goes into the bundle`,
          fix: isSecret
            ? "Keep secrets on the server without the prefix; rotate the value if it was built"
            : "Keep it only when its provider made it for browsers",
        });
      }
    }
  }
  const outDir = folder("build.outDir", viteRoot, "dist");
  if (typeof outDir === "string" && !isIgnored(join(outDir, "index.html"))) {
    add({
      severity: "warn",
      rule: "gitignore-dist",
      file: ".gitignore",
      message: `.gitignore does not ignore ${rel(outDir)}`,
      fix: `Add ${rel(outDir)} to .gitignore`,
    });
  }
  const publicDir = folder("*.publicDir", viteRoot, "public");
  if (typeof publicDir === "string" && existsSync(publicDir)) {
    const forbidden = new RegExp(rules.forbiddenPublicFiles, "i");
    for (const file of walk(publicDir, unread, () => true)) {
      const path = relative(publicDir, file).split("\\").join("/");
      if (!forbidden.test(path) || isVideoSegment(file)) continue;
      add({
        severity: "error",
        rule: "public-forbidden-file",
        file: rel(file),
        message:
          "public/ is copied to the build and served unfiltered; this file should not be public",
        fix: "Move it out of public/",
      });
    }
  }

  // Vite API under Bun with .env loading on ---------------------------------------------
  if (!isEnvLoadingOff(readText(join(root, "bunfig.toml")))) {
    const isOwnFolder = (path: string, name: string): boolean =>
      !name.startsWith(".") &&
      !["node_modules", "coverage"].includes(name) &&
      path !== outDir &&
      path !== publicDir &&
      !isIgnored(join(path, "x")) &&
      !existsSync(join(path, "package.json"));
    // Without a script that names the file, the lock file tells who runs it.
    const hasOtherManager =
      ["package-lock.json", "yarn.lock", "pnpm-lock.yaml"].some((name) =>
        rootFiles.includes(name),
      ) && !Object.values(scripts).some((body) => /\bbunx?\b/.test(body));
    for (const file of walk(root, unread, isOwnFolder)) {
      const name = rel(file);
      if (!/\.[cm]?[jt]sx?$/.test(name) || configNames.has(name) || isTestFile(name)) continue;
      const starts = [...commands.values()].flat().flatMap((command) => {
        const at = command.findIndex((word) => rel(resolve(root, word)) === name);
        return at === -1 ? [] : [command.slice(0, at)];
      });
      const isSafe =
        starts.length === 0
          ? hasOtherManager
          : starts.every(
              (before) =>
                before.includes("--no-env-file") ||
                (!before.includes("bun") &&
                  before.some((word) =>
                    /^(node|tsx|ts-node|vite-node|jiti)$/.test(basename(word)),
                  )),
            );
      if (isSafe || !startsVite(readText(file) ?? "")) continue;
      add({
        severity: "warn",
        rule: "bun-env-loading",
        file: name,
        message:
          "calls the Vite API; run under Bun it loads .env.development into process.env first, and a production build can ship development values",
        fix: "bun --no-env-file <file>, or env = false in bunfig.toml",
      });
    }
  }

  return findings;
}

/** `env = false`, or `file = false` in the section `[env]`, of a bunfig.toml. */
function isEnvLoadingOff(bunfig: string | null): boolean {
  let parsed: unknown;
  try {
    parsed = Bun.TOML.parse(bunfig ?? "");
  } catch {
    return false;
  }
  const env = isRecord(parsed) ? parsed.env : undefined;
  return env === false || (isRecord(env) && env.file === false);
}

function main(): number {
  let options: Options | "help";
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`vite-audit: ${messageOf(error)}\n\n${USAGE}`);
    return 2;
  }
  if (options === "help") {
    console.log(USAGE);
    return 0;
  }
  let findings: Finding[];
  try {
    findings = audit(options, loadRules(options.rulesPath));
  } catch (error) {
    console.error(`vite-audit: ${messageOf(error)}`);
    return 2;
  }
  findings.sort((a, b) =>
    a.severity === b.severity ? a.file.localeCompare(b.file) : a.severity === "error" ? -1 : 1,
  );
  const errors = findings.filter((finding) => finding.severity === "error").length;
  const warnings = findings.length - errors;
  if (options.json) {
    console.log(JSON.stringify({ root: options.root, errors, warnings, findings }, null, 2));
  } else {
    for (const finding of findings) {
      const where = finding.line === undefined ? finding.file : `${finding.file}:${finding.line}`;
      console.log(
        `${finding.severity.padEnd(5)}  ${finding.rule}  ${where}\n       ${finding.message}\n       fix: ${finding.fix}`,
      );
    }
    console.log(`${errors} error(s), ${warnings} warning(s)`);
  }
  if (errors > 0) return 1;
  if (options.strict && warnings > 0) return 1;
  return 0;
}

process.exit(main());
