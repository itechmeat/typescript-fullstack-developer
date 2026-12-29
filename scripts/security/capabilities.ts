/**
 * What the scripts of the topic security share: the code of a file without
 * its types and texts, and which powers it uses. Not a program of its own.
 *
 * Bun's own parser prints the code first, so types, JSX text and comments are
 * gone and a name in quotes (`Bun["spawn"]`) reads like the plain one.
 * Strings, template text and regular expressions do not count.
 *
 * Two powers to write depend on the arguments, so each call is judged alone:
 *   - `open` and `openSync` of `fs` write unless their flags are left out or a
 *     literal that only reads ("r", "rs", O_RDONLY).
 *   - A database of bun:sqlite or node:sqlite is written unless its options are
 *     a literal with `readonly: true` (`readOnly: true` in node:sqlite).
 * Flags or options that cannot be read, and one of these functions handed on
 * under another name, count as a write.
 *
 * Limits. No list of this kind is complete, so an empty result is no proof:
 *   - a name that is computed when the program runs and an alias
 *     (`const b = Bun`, `[a].map(unlinkSync)`) are not followed;
 *   - what a package can do, and a file handle or a database that comes from
 *     one, is not known;
 *   - the text of a statement is not read: `VACUUM INTO` writes a file from a
 *     database that is open for reading only;
 *   - `flag: "w"` in the options of a call that reads is seen only in a literal;
 *   - `Bun.build` with an `outdir`, `Bun.mmap` and the snapshots and reports of
 *     the runtime also write files and are not seen.
 */

import { isBuiltin } from "node:module";

import { blank, importsOf } from "../architecture/source.ts";

export const POWERS = ["writes", "starts", "network", "loads", "environment"] as const;
export type Power = (typeof POWERS)[number];

const CODE: Readonly<Record<Power, RegExp>> = {
  writes:
    /\b(?:write(?:File|v)?(?:Sync)?|appendFile(?:Sync)?|mkdir(?:Sync)?|mkdtemp(?:Disposable)?(?:Sync)?|rm(?:dir)?(?:Sync)?|unlink(?:Sync)?|rename(?:Sync)?|copyFile(?:Sync)?|cp(?:Sync)?|symlink(?:Sync)?|link(?:Sync)?|[fl]?ch(?:mod|own)(?:Sync)?|f?truncate(?:Sync)?|[fl]?utimes(?:Sync)?|createWriteStream|(?:File)?WriteStream|Utf8Stream)\s*\(/,
  starts: /\bBun\s*\.\s*(?:spawn(?:Sync)?|WebView|\$)|(?<![\w.$])\$`|\bnew\s+Worker\s*\(/,
  network:
    /=\s*(?:globalThis\s*\.\s*)?fetch\b|(?<![\w.$])(?:fetch|XMLHttpRequest|WebSocket|EventSource)\s*\(|\b(?:globalThis|window|self)\s*\.\s*fetch\b|\bBun\s*\.\s*(?:fetch|connect|listen|serve|udpSocket|s3|S3Client|sql|SQL|redis|RedisClient|WebView)\b|\.\s*sendBeacon\s*\(|\.goto\s*\(/,
  loads: /(?<![\w.$])(?:import|require)\s*\(\s*(?!["'])|\b(?:createRequire|getBuiltinModule)\s*\(/,
  environment: /\b(?:process|Bun|import\s*\.\s*meta)\s*\.\s*env\b/,
};

/** Modules whose import alone gives the power. */
const MODULES: Partial<Readonly<Record<Power, RegExp>>> = {
  starts: /^(?:node:)?(?:child_process|cluster|worker_threads)$|^bun:ffi$/,
  network: /^(?:node:)?(?:https?|http2|net|tls|dgram|dns)(?:\/promises)?$/,
  // Code from an address: nobody finds it in the folder.
  loads: /^(?:https?|data|file):/,
};

/** Modules whose members are read as members of the global, or of `fs`. */
const OWNERS: readonly (readonly [RegExp, string])[] = [
  [/^bun$/, "Bun"],
  [/^(?:node:)?process$/, "process"],
  [/^(?:node:)?fs(?:\/promises)?$/, "fs"],
];
const FROM = String.raw`(?:from\s*|=\s*(?:await\s+import|require)\s*\(\s*)(["'])( *)`;
/** `import { a as b } from "bun"`, `const { a: b } = require("bun")`, `const { a } = Bun`. */
const MEMBERS = new RegExp(
  String.raw`\{([^{}]*)\}\s*(?:${FROM}\2|=\s*(?:globalThis\s*\.\s*)?(Bun|process)\b)`,
  "g",
);
/** `import proc from "node:process"`, `import * as b from "bun"`. */
const WHOLE = new RegExp(String.raw`\bimport\s*(?:\*\s*as\s+)?([\w$]+)[^;"'()]*?${FROM}\2`, "g");

/** `Bun.file` reads; these three calls on what it gives change the file. */
const CHANGES_BUN_FILE = /\.\s*(?:delete|unlink|writer)\s*\(/;

const FS = /^(?:node:)?fs(?:\/promises)?$/;
/** The modules that open a database, and the option that opens it for reading only. */
const SQLITE: readonly (readonly [module: RegExp, option: string])[] = [
  [/^bun:sqlite$/, "readonly"],
  [/^node:sqlite$/, "readOnly"],
];
const DATABASE = /^(?:default|Database|DatabaseSync)$/;
/** Members of these modules that open no database. */
const NO_DATABASE = /^(?:constants|SQLiteError|Statement|StatementSync)$/;
/** `import db from "./a.db" with { type: "sqlite" }` opens it for writing. */
const DATABASE_IMPORT = /\bwith\s*:?\s*\{\s*["']?type["']?\s*:\s*(["'])sqlite\1/;
/** Flags of `open` that change nothing. */
const READING_FLAG = /^(?:rs?|sr)$/;
const READING_CONSTANT =
  /^(?:0|(?:[\w$]+\s*\.\s*)*O_(?:RDONLY|CLOEXEC|DIRECT|DIRECTORY|NOATIME|NOCTTY|NOFOLLOW|NONBLOCK|SYNC|DSYNC|SYMLINK))$/;
/** Calls that read, unless `flag` or `flags` in their options says otherwise. */
const READS_BY_FLAG = /\b(?:createReadStream|(?:File)?ReadStream|readFile(?:Sync)?)\s*(?=\()/g;

/** `process.stdout.write(...)` prints; it changes no file. */
const PRINTS = /\bprocess\s*\.\s*std(?:out|err)\s*\.\s*write\s*\(/g;

/** The name of a method or a function where it is declared: it calls nothing. */
const DECLARED = /(?<![\w$])([\w$]+)(?=\((?:[^()]|\([^()]*\))*\) \{)/g;

export type Loader = "js" | "jsx" | "ts" | "tsx";

export interface Code {
  /** The printed program. */
  readonly text: string;
  /** The same with its strings, template text and regular expressions blanked; the offsets are equal. */
  readonly code: string;
  /** What it imports by a literal path, types left out. */
  readonly imports: readonly string[];
  /** False when it does not parse: then the source was read as it stands. */
  readonly parsed: boolean;
  /** It imports a database file as a module; the printed program does not show it. */
  readonly importsDatabase: boolean;
}

export function readCode(source: string, loader: Loader = "ts"): Code {
  let text = source;
  let parsed = true;
  try {
    text = new Bun.Transpiler({
      loader,
      // @ts-expect-error A macro would run here, inside the audit. Bun takes `false`, its types do not.
      macro: false,
      deadCodeElimination: false,
      trimUnusedImports: false,
      define: { "process.env.NODE_ENV": "process.env.NODE_ENV" },
    }).transformSync(source);
  } catch {
    parsed = false;
  }
  text = text
    // The scan below cannot tell these divisions and this start of a line from each other.
    .replace(/(\+\+|--|\.(?:return|typeof|case|in|of|throw|await)) \/ /g, "$1 * ")
    .replace(/^(\s*)\/(?![/*])/gm, "$1;/")
    .replace(/(?<!\\)" \+ "/g, "")
    .replace(/(?<=[\w$)\]])(?:\?\.)?\["([A-Za-z_$][\w$]*)"\]/g, ".$1")
    .replace(/\?\.(?=[([])/g, "")
    .replace(/\?\.(?=[\w$#])/g, ".");
  const imports = importsOf(text).flatMap(({ specifier, typeOnly }) => (typeOnly ? [] : specifier));
  const importsDatabase = DATABASE_IMPORT.test(blank(source, true));
  return { text, code: blank(text).replace(DECLARED, spaceOut), imports, parsed, importsDatabase };
}

const spaceOut = (name: string): string =>
  /^(?:if|for|while|switch|catch|with|function)$/.test(name) ? name : " ".repeat(name.length);

/** The code, and a line `Bun.spawn(` for each member that was imported or taken out under its own name. */
function withMembers({ text, code }: Code): string {
  const ownerAt = (match: RegExpExecArray, blanks: string): string | undefined => {
    const end = match.index + match[0].length - 1;
    const name = text.slice(end - blanks.length, end);
    return OWNERS.find(([module]) => module.test(name))?.[1];
  };
  let all = code;
  for (const match of code.matchAll(MEMBERS)) {
    const [, names = "", , blanks = "", global] = match;
    const owner = global ?? ownerAt(match, blanks);
    if (owner === undefined) continue;
    for (const [item, name] of names.matchAll(/([\w$]+)[^,]*/g)) {
      // A function of `fs` under its own name is seen where it is called.
      if (owner !== "fs" || /\sas\s|:/.test(item)) all += `\n${owner}.${name}(`;
    }
  }
  for (const match of code.matchAll(WHOLE)) {
    const [, alias = "", , blanks = ""] = match;
    const owner = ownerAt(match, blanks);
    if (owner === undefined || alias === owner) continue;
    const used = new RegExp(String.raw`(?<![\w.$])${RegExp.escape(alias)}(?=\s*\.)`, "g");
    all = all.replace(used, owner);
  }
  return all;
}

// --- calls that write or read by their arguments ------------------------------

interface Part {
  readonly start: number;
  readonly end: number;
}

const textOf = ({ text }: Code, { start, end }: Part): string => text.slice(start, end).trim();

/** What stands between the commas of the bracket at `open`: arguments, or the entries of an object. */
function partsAt(read: Code, open: number): { readonly parts: readonly Part[]; end: number } {
  const parts: Part[] = [];
  let depth = 0;
  let start = open + 1;
  for (let at = open; at < read.code.length; at += 1) {
    const char = read.code.charAt(at);
    if ("([{".includes(char)) depth += 1;
    else if (")]}".includes(char)) depth -= 1;
    if (depth > 1 || (depth === 1 && char !== ",")) continue;
    if (textOf(read, { start, end: at }) !== "") parts.push({ start, end: at });
    start = at + 1;
    if (depth === 0) return { parts, end: at + 1 };
  }
  return { parts, end: read.code.length };
}

/** The entries of an object literal by name, or undefined when one of them cannot be read. */
function entriesOf(read: Code, part: Part | undefined): Map<string, string> | undefined {
  if (part === undefined) return undefined;
  const open = part.start + read.text.slice(part.start, part.end).search(/\S/);
  if (read.code[open] !== "{") return undefined;
  const { parts, end } = partsAt(read, open);
  if (read.text.slice(end, part.end).trim() !== "") return undefined;
  const entries = new Map<string, string>();
  for (const entry of parts) {
    const shape = /^(["']?)([\w$]+)\1(?:\s*:\s*([^]+))?$/.exec(textOf(read, entry));
    if (shape === null) return undefined;
    entries.set(shape[2] ?? "", shape[3] ?? "");
  }
  return entries;
}

function isReadingFlag(flag: string): boolean {
  if (/^(?:undefined|void 0|null)$/.test(flag)) return true;
  const word = /^(["'`])(\w+)\1$/.exec(flag)?.[2];
  if (word !== undefined) return READING_FLAG.test(word);
  // `O_RDONLY | (O_NOFOLLOW ?? 0)`: each constant alone.
  const constants = flag.replace(/[()]/g, "").split(/\||\?\?/);
  return constants.every((name) => READING_CONSTANT.test(name.trim()));
}

/** Does the `open(path, flags)` with its bracket at `at` only read? */
function opensToRead(read: Code, at: number): boolean {
  const [, flags, ...more] = partsAt(read, at).parts;
  if (flags === undefined) return true;
  const text = textOf(read, flags);
  // `open(path, callback)`: the flags are left out.
  const isCallback = /^(?:async\s+)?(?:function\b|\([^()]*\)\s*=>|[\w$]+\s*=>)/.test(text);
  return more.length === 0 && isCallback ? true : isReadingFlag(text);
}

/** Does the `new Database(file, options)` with its bracket at `at` only read? */
const opensDatabaseToRead = (read: Code, at: number, option: string): boolean =>
  /^(?:true|!0)$/.test(entriesOf(read, partsAt(read, at).parts[1])?.get(option) ?? "");

/** A place in the code where a module, or one of its members, is used. */
interface Use extends Part {
  /** The member, or undefined for the module as a whole or its default export. */
  readonly member: string | undefined;
}

/** Every use of the modules that `module` names, by whatever name the file gave them. */
function usesOf(read: Code, module: RegExp): Use[] {
  const { code, text } = read;
  const uses: Use[] = [];
  const locals = new Map<string, string | undefined>();
  /** Where names are bound: they are used elsewhere. */
  const bindings: Part[] = [];
  const bind = (pattern: string, start: number): void => {
    bindings.push({ start, end: start + pattern.length });
    const list = /\{([^{}]*)\}/.exec(pattern);
    const whole = /^\s*(?:\*\s*as\s+)?([\w$]+)/.exec(pattern)?.[1];
    if (whole !== undefined) locals.set(whole, undefined);
    for (const item of (list?.[1] ?? "").split(",")) {
      if (item.trim() === "") continue;
      const [, name, local] =
        /^\s*([\w$]+)(?:\s*(?:\bas\b|:)\s*([\w$]+))?\s*(?:=.*)?$/s.exec(item) ?? [];
      // `...rest` or a name in quotes: it may be any member.
      if (name === undefined) uses.push({ start, end: start, member: "?" });
      else if (name === "promises") locals.set(local ?? name, undefined);
      else locals.set(local ?? name, name);
    }
  };
  /** `const x = <here>;` and `const { a } = <here>;` give names. Anything else is a use. */
  const bindOrUse = (start: number, end: number): void => {
    const before = code.slice(Math.max(0, start - 1000), start);
    const target = /(?<=\b(?:const|let|var)\s+)(\{[^{}]*\}|[\w$]+)\s*=\s*[\s(]*(?:await\s+)?$/.exec(
      before,
    );
    const after = /^[\s)]*(?:\.\s*(?:promises|default)\b[\s)]*)*/.exec(code.slice(end))?.[0] ?? "";
    const isWhole = /[;,\n]/.test(code.charAt(end + after.trimEnd().length) || ";");
    if (target === null || !isWhole) uses.push({ start, end, member: undefined });
    else bind(target[1] ?? "", start - before.length + target.index);
  };

  for (const match of code.matchAll(/\b(from\s*|(?:import|require)\s*\(\s*)(["'`])( *)\2/g)) {
    const end = match.index + match[0].length;
    if (!module.test(text.slice(end - 1 - (match[3]?.length ?? 0), end - 1))) continue;
    if (match[1]?.startsWith("from") !== true) {
      const close = code.indexOf(")", end);
      if (close >= 0) bindOrUse(match.index, close + 1);
      continue;
    }
    const before = code.slice(Math.max(0, match.index - 4000), match.index);
    const clause = /\b(import|export)\b((?:(?!\b(?:import|export)\b)[^;"'()])*)$/.exec(before);
    if (clause === null) continue;
    const [, keyword = "", names = ""] = clause;
    const start = match.index - names.length;
    if (keyword === "import") {
      bind(names, start);
      continue;
    }
    // Another file gets these members, and nobody follows them there.
    for (const [name] of names.includes("*") ? ["?"] : names.matchAll(/(?<!\bas\s+)[\w$]+/g))
      if (name !== "as") uses.push({ start: match.index, end: match.index, member: name });
  }

  // A Map gives the names that are added while it is read.
  for (const [local, member] of locals) {
    const name = new RegExp(
      String.raw`(?<![\w$]|(?<!\.\.)\.\s*)${RegExp.escape(local)}(?![\w$])`,
      "g",
    );
    // `const open = text.indexOf("<")`: a value of the file has the name too, so only a call counts.
    const isShared = new RegExp(
      String.raw`\b(?:const|let|var)\s(?:[^;]*,)?\s*${RegExp.escape(local)}\s*=(?!=)`,
    ).test(code);
    for (const { index } of code.matchAll(name)) {
      const end = index + local.length;
      if (isShared && member !== undefined && !/^\s*\(/.test(code.slice(end))) continue;
      if (bindings.some((part) => index >= part.start && index < part.end)) continue;
      // A key of an object with the same name.
      if (/^\s*:/.test(code.slice(end)) && /[{,]\s*$/.test(code.slice(0, index))) continue;
      if (member === undefined) bindOrUse(index, end);
      else uses.push({ start: index, end, member });
    }
  }
  return uses;
}

/** What follows a use: the member it takes, `promises` and `default` stepped over, and its call. */
function stepInto({ code }: Code, use: Use): { member: string | undefined; end: number } {
  if (use.member !== undefined) return { member: use.member, end: use.end };
  const [path = "", member] =
    /^[\s)]*(?:\.\s*(?:promises|default)\b[\s)]*)*(?:\.\s*([\w$]+))?/.exec(code.slice(use.end)) ??
    [];
  return { member, end: use.end + path.length };
}

/** Where the bracket of a call stands that begins at `at`, or -1 when nothing is called there. */
function callAt({ code }: Code, at: number): number {
  const gap = /^[\s)]*\(/.exec(code.slice(at))?.[0];
  return gap === undefined ? -1 : at + gap.length - 1;
}

/** Is a file opened with flags that write, or with flags that cannot be read? */
function writesByFlag(read: Code): boolean {
  const { code } = read;
  for (const use of usesOf(read, FS)) {
    const { member, end } = stepInto(read, use);
    if (member === "?") return true;
    if (member !== "open" && member !== "openSync") continue;
    const call = callAt(read, end);
    if (call < 0 || !opensToRead(read, call)) return true;
  }
  // Whatever object it is called on: only `fs` has this name.
  for (const { index, 0: name } of code.matchAll(/\bopenSync\s*(?=\()/g))
    if (!opensToRead(read, index + name.length)) return true;
  for (const { index, 0: name } of code.matchAll(READS_BY_FLAG)) {
    const options = entriesOf(read, partsAt(read, index + name.length).parts[1]);
    const flag = options?.get("flag") ?? options?.get("flags");
    if (flag !== undefined && !isReadingFlag(flag)) return true;
  }
  return false;
}

/** Is a database opened for writing, or in a way that cannot be read? */
function writesDatabase(read: Code): boolean {
  if (read.importsDatabase) return true;
  return SQLITE.some(([module, option]) =>
    usesOf(read, module).some((use) => {
      const step = stepInto(read, use);
      const before = read.code.slice(Math.max(0, use.start - 40), use.start);
      if (step.member !== undefined && NO_DATABASE.test(step.member)) return false;
      if (/\b(?:instanceof|typeof)\s*$/.test(before)) return false;
      let { end } = step;
      // `Database.open(...)`, with the default export or the class itself.
      const isOpen = step.member === "open" && use.member === undefined;
      const isClass = step.member === undefined || DATABASE.test(step.member);
      if (!isOpen && !isClass) return true;
      const opener = /^\s*\.\s*open\b/.exec(read.code.slice(end))?.[0];
      if (!isOpen && opener !== undefined) end += opener.length;
      else if (!isOpen && !/\bnew[\s(]+$/.test(before)) return true;
      const call = callAt(read, end);
      return call < 0 || !opensDatabaseToRead(read, call, option);
    }),
  );
}

/** The powers the code of a file uses. */
export function powersOf(source: string | Code): Set<Power> {
  const read = typeof source === "string" ? readCode(source) : source;
  const code = withMembers(read).replace(PRINTS, "");
  const modules = read.imports;
  const changesFiles =
    (/\bBun\s*\.\s*file\b/.test(code) && CHANGES_BUN_FILE.test(code)) ||
    writesByFlag(read) ||
    writesDatabase(read);
  return new Set(
    POWERS.filter(
      (power) =>
        (power === "writes" && changesFiles) ||
        CODE[power].test(code) ||
        modules.some((name) => MODULES[power]?.test(name) === true),
    ),
  );
}

/** The packages a file imports. What they can do is not looked at. */
export function packagesOf({ imports }: Code): string[] {
  const names = imports
    .map((specifier) => /^(?:@[\w.-]+\/)?[\w.-]+(?=\/|$)/.exec(specifier)?.[0] ?? "")
    .filter((name) => name !== "" && !name.startsWith(".") && name !== "bun" && !isBuiltin(name));
  return [...new Set(names)].toSorted();
}
