/**
 * What the scripts of the topic security share: the code of a file without
 * its types and texts, and which powers it uses. Not a program of its own.
 *
 * Bun's own parser prints the code first, so types, JSX text and comments are
 * gone and a name in quotes (`Bun["spawn"]`) reads like the plain one.
 * Strings, template text and regular expressions do not count.
 * Limits: a name that is computed when the program runs and an alias
 * (`const b = Bun`) are not followed, and what a package can do is not known.
 */

import { isBuiltin } from "node:module";

import { blank, importsOf } from "../architecture/source.ts";

export const POWERS = ["writes", "starts", "network", "loads", "environment"] as const;
export type Power = (typeof POWERS)[number];

const CODE: Readonly<Record<Power, RegExp>> = {
  writes:
    /\b(?:write(?:File|v)?(?:Sync)?|appendFile(?:Sync)?|mkdir(?:Sync)?|mkdtemp(?:Sync)?|rm(?:dir)?(?:Sync)?|unlink(?:Sync)?|rename(?:Sync)?|copyFile(?:Sync)?|cp(?:Sync)?|symlink(?:Sync)?|link(?:Sync)?|chmod(?:Sync)?|truncate(?:Sync)?|createWriteStream)\s*\(/,
  starts: /\bBun\s*\.\s*(?:spawn(?:Sync)?|\$)|(?<![\w.$])\$`|\bnew\s+Worker\s*\(/,
  network:
    /=\s*(?:globalThis\s*\.\s*)?fetch\b|(?<![\w.$])(?:fetch|XMLHttpRequest|WebSocket|EventSource)\s*\(|\b(?:globalThis|window|self)\s*\.\s*fetch\b|\bBun\s*\.\s*(?:fetch|connect|listen|serve|udpSocket|s3|S3Client|sql|SQL|redis|RedisClient)\b|\.\s*sendBeacon\s*\(|\.goto\s*\(/,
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
/** A database in a file, unless the code opens it with `readonly: true`. */
const SQLITE = /^(?:bun|node):sqlite$/;
const READS_ONLY = /\breadonly: true\b/i;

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
  return { text, code: blank(text).replace(DECLARED, spaceOut), imports, parsed };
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

/** The powers the code of a file uses. */
export function powersOf(source: string | Code): Set<Power> {
  const read = typeof source === "string" ? readCode(source) : source;
  const code = withMembers(read).replace(PRINTS, "");
  const modules = read.imports;
  const changesFiles =
    (/\bBun\s*\.\s*file\b/.test(code) && CHANGES_BUN_FILE.test(code)) ||
    (modules.some((name) => SQLITE.test(name)) && !READS_ONLY.test(code));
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
