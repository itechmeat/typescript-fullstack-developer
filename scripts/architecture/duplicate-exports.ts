#!/usr/bin/env bun
/**
 * Lists helpers that were written twice in the packages of a workspace. An
 * author who does not find a helper writes it again, and the copies then
 * change apart.
 *
 *   bun duplicate-exports.ts [<folder> | --root <folder>] [--min <characters>] [--strict] [--json]
 *
 * It reads the functions and constants at the top level of every source file
 * in the packages that architecture.json names, except tests (*.test.*, *.spec.*
 * and the folders test, tests, e2e, __tests__ and __mocks__), stories
 * (*.stories.*), generated files (*.gen.*, or a comment at the top such as
 * "@generated" or "DO NOT EDIT") and folders named dist, build, coverage, out
 * and public outside src/:
 *
 *   same-body   the same function under one or several names, exported or not.
 *               Comments, white space, its own name and the names of its
 *               parameters, types and local values are ignored. Two functions
 *               that use different values of their files are different. An error
 *   same-name   one exported function or constant name (no default export) in two files,
 *               with different bodies. A candidate: two contexts may use one
 *               word for two things. An error only with --strict. The routes of
 *               TanStack Router are left out: the router asks for the name
 *   stale-allow an entry of "duplicates.allow" that matches nothing. An error
 *
 * Types are not listed: contexts keep their own types on purpose. A
 * function shorter than --min characters (default 60, without white space) is
 * not compared. The source must be formatted: a declaration ends before the
 * next line that starts in the first column.
 *
 * Exit codes:
 *   0  no error (candidates may be listed); with --strict, nothing at all
 *   1  at least one error; with --strict, at least one candidate too
 *   2  input error (no architecture.json, no source file, bad argument)
 *
 * Needs only Bun. It reads files and changes nothing.
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import {
  blank,
  InputError,
  isGenerated,
  isTestFile,
  printFindings,
  readArchitecture,
  readArgs,
  readRoot,
  runScript,
  shownFrom,
  sourceFiles,
  type Finding,
} from "./source.ts";

const USAGE = `Usage: bun duplicate-exports.ts [<folder>] [options]

Lists functions that were written twice and exported names declared twice.

  --root <folder>  the root of the workspace, also as <folder> (default: the current folder)
  --min <number>   shortest function that is compared (default: 60 characters)
  --strict         candidates (same-name) fail the run too
  --json           print the findings as JSON
  --help           print this text

Exit codes: 0 no error, 1 errors (or any finding with --strict), 2 input error.`;

const DEFAULT_MIN = 60;
const DECLARATION =
  /^(export\s+)?(default\s+)?(?:async\s+)?(?:(?:function\b\s*\*?|const\s)\s*([A-Za-z_$][\w$]*)?|(?=[(<]|[\w$]+\s*=>))/;

interface Declaration {
  readonly name: string;
  readonly file: string;
  readonly line: number;
  /** The name other files import, or undefined for a default export and for one that is not exported. */
  readonly exported: string | undefined;
  /** The normalized text of a function, or undefined for a constant that is none. */
  readonly body: string | undefined;
  /** The same with the values of the file that the function uses. */
  readonly whole: string | undefined;
}

const PAIRS: Readonly<Record<string, string>> = { "(": ")", "[": "]", "{": "}", "<": ">" };

/** The offset after the bracket that closes the one at `start`. The `>` of an arrow closes nothing. */
function closing(code: string, start: number): number {
  const open = code.charAt(start);
  const close = PAIRS[open];
  let depth = 0;
  for (let at = start; at < code.length; at += 1) {
    if (code[at] === open) depth += 1;
    else if (code[at] === close && !(open === "<" && code[at - 1] === "=")) depth -= 1;
    if (depth === 0) return at + 1;
  }
  return code.length;
}

/**
 * The offsets of the names that the pattern in the brackets at `start` declares: parameters,
 * `[a, b]`, `{ a, b: c }`. The types and the default values between them declare nothing.
 */
function bound(code: string, start: number): number[] {
  const end = closing(code, start) - 1;
  const found: number[] = [];
  let at = start + 1;
  while (at < end) {
    const part = /(?:\s|\.\.\.|(?:readonly|public|private|protected|const|in|out)\s)*/y;
    part.lastIndex = at;
    at += part.exec(code)?.[0].length ?? 0;
    const key = /(?:[\w$]+|"[^"]*"|'[^']*'|\[[^\]]*\])\s*:\s*/y;
    key.lastIndex = at;
    if (code[start] === "{") at += key.exec(code)?.[0].length ?? 0;
    if (code[at] === "{" || code[at] === "[") found.push(...bound(code, at));
    else if (/[A-Za-z_$]/.test(code.charAt(at))) found.push(at);
    while (at < end && code[at] !== ",")
      at = /[([{<]/.test(code.charAt(at)) ? closing(code, at) : at + 1;
    at += 1;
  }
  return found;
}

/** What stands before the brace of an object; `${`, `={` and `>{` open an expression. */
const OBJECT = /(?:[(,:?[{&|]|=\s|\b(?:return|const|let|var|default|yield))\s*$/;

/** Where a function names its parameters, its type parameters and its local values. */
const BINDERS: readonly RegExp[] = [
  /\b(?:const|let|var)\s+(?=[\w$[{])/g,
  /\bfunction\b\s*\*?\s*(?=[\w$])/g,
  /\bfunction\b\s*\*?\s*[\w$]*\s*(?=[<(])/g,
  /\bfunction\b\s*\*?\s*[\w$]*\s*<[^()]*>\s*(?=\()/g,
  /\bcatch\s*(?=\()/g,
  /(?<![\w$.])(?=[A-Za-z_$][\w$]*\s*=>)/g,
  // The parameters of an arrow function, and the types before them.
  /(?=\((?:[^()]|\([^()]*\))*\)\s*(?::[^;{}=]*)?=>)/g,
  /(?=<[^()]*>\s*\()(?<=[=(,:]\s*|\basync\s*)/g,
];

/**
 * The text of a function without what a copy usually changes: names, layout,
 * comments. `code` is the same text with strings blanked, so a word in it is a name.
 */
function normalize(text: string, code: string): string {
  const declared = new Set<number>();
  for (const binder of BINDERS)
    for (const match of code.matchAll(binder)) {
      const at = match.index + match[0].length;
      for (const offset of /[[{(<]/.test(code.charAt(at)) ? bound(code, at) : [at])
        declared.add(offset);
    }
  const nameAt = (at: number): string => /^[\w$]+/.exec(code.slice(at, at + 200))?.[0] ?? "";
  // Numbered in the order of their first use, so two copies get the same numbers.
  const locals = new Map([...declared].map((at) => [nameAt(at), -1]));
  let count = 0;
  let result = "";
  let copied = 0;
  /** For each open bracket: whether it is the brace of an object or of its pattern. */
  const open: boolean[] = [];
  for (const { 0: word, index } of code.matchAll(
    /[([{}\])]|(?<![\w$]|(?<!\.\.)\.)[A-Za-z_$][\w$]*/g,
  )) {
    const before = code.slice(Math.max(0, index - 200), index);
    if (/[([{]/.test(word)) open.push(word === "{" && OBJECT.test(before));
    else if (/[)\]}]/.test(word)) open.pop();
    const known = locals.get(word);
    if (known === undefined) continue;
    const after = code.slice(index + word.length, index + word.length + 200);
    const isInObject = open.at(-1) === true && /[{,]\s*$/.test(before);
    // A key and an attribute are part of the result, not a name of the function.
    if (!declared.has(index) && ((isInObject && /^\s*:/.test(after)) || /^=[{"']/.test(after)))
      continue;
    const number = known < 0 ? count : known;
    if (known < 0) {
      locals.set(word, number);
      count += 1;
    }
    // `{ width }` is `{ width: width }`.
    const isShort = isInObject && /^\s*([,}]|=[^=>])/.test(after);
    result += `${text.slice(copied, index)}${isShort ? `${word}:` : ""}\u0001${number}`;
    copied = index + word.length;
  }
  return (result + text.slice(copied)).replace(/\s+/g, "").replace(/,([)\]}>])/g, "$1");
}

function declarationsOf(source: string, path: string, file: string): Declaration[] {
  const code = blank(source, false, path);
  const lines = code.split("\n");
  const readable = blank(source, true, path).split("\n");
  // `export { a, b as c }`: the names that other files import.
  const exported = new Map<string, string>();
  for (const [, names = ""] of code.matchAll(/^export\s*\{([^}]*)\}(?!\s*from\b)/gm))
    for (const item of names.split(",")) {
      const [name = "", as = name] = item.trim().split(/\s+as\s+/);
      if (as !== "default") exported.set(name, as);
    }
  const starts = lines.flatMap((line, index) => (/^[A-Za-z@]/.test(line) ? [index] : []));
  const found = new Map<string, Declaration>();
  const texts = new Map<string, { text: string; words: Set<string> }>();
  for (const [position, start] of starts.entries()) {
    const [, isExport, isDefault, named] = DECLARATION.exec(lines[start] ?? "") ?? [];
    const name = named ?? (isDefault === undefined ? undefined : "default");
    if (name === undefined) continue;
    const end = starts[position + 1] ?? lines.length;
    const partOf = (all: readonly string[]): string =>
      all
        .slice(start, end)
        .join("\n")
        .replace(/^export\s+(default\s+)?/, "");
    const body = partOf(lines);
    if (/=\s*create(?:Lazy)?(?:File|Root)Route\w*\s*[<(]/.test(body)) continue;
    texts.set(name, {
      text: partOf(readable).replace(/\s+/g, ""),
      words: new Set(body.match(/(?<![\w$.])[A-Za-z_$][\w$]*/g)),
    });
    const isFunction = /^(async\s+)?function\b/.test(body) || body.includes("=>");
    // One name counts once in a file: of the overloads of a function the last one has the body.
    found.set(name, {
      name,
      file,
      line: start + 1,
      exported: isExport !== undefined && isDefault === undefined ? name : exported.get(name),
      body: isFunction ? normalize(partOf(readable), body) : undefined,
      whole: undefined,
    });
  }
  return [...found.values()].map((declared) => {
    // The set grows while it is read: a value leads to the values it uses.
    const uses = new Set([declared.name]);
    for (const name of uses)
      for (const word of texts.get(name)?.words ?? []) if (texts.has(word)) uses.add(word);
    uses.delete(declared.name);
    const parts = [...uses].toSorted().map((name) => texts.get(name)?.text ?? "");
    const whole = declared.body === undefined ? undefined : [declared.body, ...parts].join("\n");
    return { ...declared, whole };
  });
}

const places = (group: readonly Declaration[]): string =>
  group.map(({ name, file, line }) => `${name} (${file}:${line})`).join(", ");

runScript(USAGE, (argv) => {
  const args = readArgs(argv, ["--root", "--min"], ["--json", "--strict"]);
  const root = readRoot(args.value("--root"));
  const min = Number(args.value("--min") ?? DEFAULT_MIN);
  if (!Number.isInteger(min) || min < 1) throw new InputError("--min needs a whole number above 0");
  const { packages, allowedDuplicates } = readArchitecture(root);
  const shown = shownFrom(root);

  const files = packages.flatMap(({ path }) => {
    const folder = join(root, path);
    if (!existsSync(folder)) throw new InputError(`${path} does not exist`);
    return sourceFiles(folder).filter(
      (file) => !isTestFile(shown(file)) && !/\.stories\.[cm]?[jt]sx?$/.test(file),
    );
  });
  if (files.length === 0) throw new InputError("the packages hold no source file");
  const declarations = files.flatMap((file) => {
    const source = readFileSync(file, "utf8");
    return isGenerated(file, source) ? [] : declarationsOf(source, file, shown(file));
  });

  const errors: Finding[] = [];
  const candidates: Finding[] = [];
  const used = new Set<string>();
  const isAllowed = (group: readonly Declaration[]): boolean => {
    const entry = allowedDuplicates.find(({ name }) => group.some((found) => found.name === name));
    if (entry !== undefined) used.add(entry.name);
    return entry !== undefined;
  };
  const reported = new Set<Declaration>();
  const bodies = Map.groupBy(
    declarations.filter(({ body }) => body !== undefined && body.length >= min),
    ({ whole }) => whole,
  );
  for (const group of bodies.values()) {
    const [first] = group;
    if (first === undefined || group.length < 2) continue;
    for (const found of group) reported.add(found);
    if (!isAllowed(group))
      errors.push({
        kind: "same-body",
        file: first.file,
        line: first.line,
        detail: `one function, ${group.length} copies: ${places(group)}`,
      });
  }
  const names = Map.groupBy(
    declarations.filter((found) => found.exported !== undefined && !reported.has(found)),
    ({ exported }) => exported,
  );
  for (const group of names.values()) {
    const [first] = group;
    if (first === undefined || group.length < 2 || isAllowed(group)) continue;
    candidates.push({
      kind: "same-name",
      file: first.file,
      line: first.line,
      detail: `one name, ${group.length} declarations: ${places(group)}`,
    });
  }
  for (const { name } of allowedDuplicates)
    if (!used.has(name))
      errors.push({
        kind: "stale-allow",
        file: "architecture.json",
        detail: `"${name}" is not declared twice any more. Remove the entry`,
      });

  const failed = errors.length > 0 || (args.has("--strict") && candidates.length > 0);
  if (args.has("--json"))
    console.log(
      JSON.stringify(
        { files: files.length, declarations: declarations.length, errors, candidates },
        null,
        2,
      ),
    );
  else {
    console.log(`${files.length} file(s), ${declarations.length} top-level value(s)`);
    printFindings([...errors, ...candidates]);
    console.log(
      errors.length + candidates.length === 0
        ? "ok: nothing is written twice"
        : `${errors.length} error(s), ${candidates.length} candidate(s)`,
    );
  }
  return failed ? 1 : 0;
});
