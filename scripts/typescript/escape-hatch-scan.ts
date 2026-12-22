#!/usr/bin/env bun
/**
 * Counts the places where TypeScript code steps outside the type checker,
 * and fails when there are more of them than a saved baseline allows.
 *
 *   bun escape-hatch-scan.ts [paths...] [--baseline <file>] [--update] [--json] [--list]
 *
 * An escape hatch is one of:
 *   any          the type `any` written in a type position (`as any` counts
 *                here and as a cast)
 *   cast         `as T` and `<T>value` (not `as const`, not `satisfies`)
 *   double-cast  `as unknown as T`
 *   non-null     the postfix `!`
 *   suppression  `@ts-ignore`, `@ts-nocheck`, `@ts-expect-error`
 *   lint-off     a comment that turns a lint rule off
 *
 * Without --baseline it prints the counts and exits 0: an inventory.
 * With --baseline it compares the counts of every kind with the file and
 * exits 1 when one of them grew. --update writes the current counts to the
 * baseline file; a kind whose count went down is always written down by
 * --update, so the allowance only shrinks unless someone edits the file.
 *
 * paths      files or folders. Default: the current folder. Folders named
 *            node_modules, dist, build, coverage, out and folders that
 *            start with a dot are skipped. Declaration files are skipped.
 * --list     print every place as file:line, not only the counts.
 * --json     print one JSON object instead of text.
 *
 * The scan reads the text with a small lexer that skips strings, template
 * text, comments and regular expressions. It does not run the compiler, so
 * it can miss an unusual form and it can report a `<T>` that is a JSX tag
 * in a .tsx file only when the tag looks like a type assertion. Treat a
 * number that looks wrong as a reason to read the listed lines.
 *
 * Exit codes:
 *   0  inventory printed, or no kind grew above the baseline
 *   1  at least one kind grew above the baseline (each is listed)
 *   2  input error (missing path, no TypeScript file under the paths,
 *      unreadable baseline, bad argument)
 *
 * Needs only Bun. It changes nothing except the baseline file under
 * --update.
 */

import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";

const USAGE = `Usage: bun escape-hatch-scan.ts [paths...] [--baseline <file>] [--update] [--json] [--list]

Counts any, casts, non-null assertions, compiler suppressions and lint
switches in TypeScript files.

Examples:
  bun escape-hatch-scan.ts src                       an inventory
  bun escape-hatch-scan.ts src --list                with every place
  bun escape-hatch-scan.ts src --baseline hatches.json --update   save the allowance
  bun escape-hatch-scan.ts src --baseline hatches.json            fail when a kind grew

Exit codes: 0 no growth, 1 a kind grew above the baseline, 2 input error.`;

const KINDS = ["any", "cast", "double-cast", "non-null", "suppression", "lint-off"] as const;
type Kind = (typeof KINDS)[number];
type Counts = Record<Kind, number>;

interface Place {
  readonly kind: Kind;
  readonly file: string;
  readonly line: number;
  readonly text: string;
}

class InputError extends Error {}

const SKIPPED_FOLDERS = new Set(["node_modules", "dist", "build", "coverage", "out"]);
const SOURCE_FILE = /\.[cm]?tsx?$/;
const DECLARATION_FILE = /\.d\.[cm]?ts$/;

function collect(path: string, into: string[]): void {
  const stat = statSync(path);
  if (stat.isFile()) {
    if (SOURCE_FILE.test(path) && !DECLARATION_FILE.test(path)) into.push(path);
    return;
  }
  for (const name of readdirSync(path).toSorted()) {
    if (name.startsWith(".") || SKIPPED_FOLDERS.has(name)) continue;
    const child = join(path, name);
    const childStat = statSync(child);
    if (childStat.isDirectory()) collect(child, into);
    else if (SOURCE_FILE.test(name) && !DECLARATION_FILE.test(name)) into.push(child);
  }
}

interface Lexed {
  /** The code with strings, template text, comments and regular expressions blanked. Line breaks stay. */
  readonly code: string;
  readonly comments: readonly { readonly text: string; readonly line: number }[];
}

/** A character before which a slash starts a regular expression, not a division. */
const REGEX_MAY_FOLLOW = /[=(,:;!&|?{}[\n+\-*%<>~^]/;
const KEYWORD_BEFORE_REGEX =
  /\b(return|typeof|case|do|else|in|of|void|delete|throw|new|await|yield)$/;

/** The text with every character but a line break turned into a space. */
function blank(text: string): string {
  return text.replace(/[^\n]/g, " ");
}

function lex(source: string): Lexed {
  let code = "";
  const comments: { text: string; line: number }[] = [];
  let line = 1;
  let index = 0;
  /** One entry per open template literal: the depth of braces inside its current `${`. */
  const templates: number[] = [];

  const take = (text: string, keep: boolean): void => {
    code += keep ? text : blank(text);
    for (const char of text) if (char === "\n") line += 1;
    index += text.length;
  };

  const readTemplateText = (): void => {
    // Called just after a backtick or after the brace that closes `${ ... }`.
    let end = index;
    while (end < source.length) {
      const char = source[end];
      if (char === "\\") end += 2;
      else if (char === "`") {
        take(source.slice(index, end), false);
        take("`", true);
        templates.pop();
        return;
      } else if (char === "$" && source[end + 1] === "{") {
        take(source.slice(index, end), false);
        // The marks stay: a slash after "${" starts a regular expression, after a backtick it divides.
        take("${", true);
        templates[templates.length - 1] = 0;
        return;
      } else end += 1;
    }
    take(source.slice(index), false);
  };

  while (index < source.length) {
    const char = source.charAt(index);
    const next = source[index + 1];
    // The open brace depth of the innermost template substitution, if inside one.
    const depth = templates.at(-1);

    if (char === "/" && next === "/") {
      const end = source.indexOf("\n", index);
      const text = source.slice(index, end < 0 ? source.length : end);
      comments.push({ text, line });
      take(text, false);
    } else if (char === "/" && next === "*") {
      const end = source.indexOf("*/", index + 2);
      const text = source.slice(index, end < 0 ? source.length : end + 2);
      comments.push({ text, line });
      take(text, false);
    } else if (char === '"' || char === "'") {
      let end = index + 1;
      while (end < source.length && source[end] !== char && source[end] !== "\n")
        end += source[end] === "\\" ? 2 : 1;
      take(source.slice(index, end + 1), false);
    } else if (char === "`") {
      templates.push(0);
      take(char, true);
      readTemplateText();
    } else if (char === "{" && depth !== undefined) {
      templates[templates.length - 1] = depth + 1;
      take(char, true);
    } else if (char === "}" && depth !== undefined) {
      if (depth === 0) {
        take(char, true);
        readTemplateText();
      } else {
        templates[templates.length - 1] = depth - 1;
        take(char, true);
      }
    } else if (char === "/") {
      const before = code.trimEnd();
      const last = before.at(-1) ?? "\n";
      const regex = REGEX_MAY_FOLLOW.test(last) || KEYWORD_BEFORE_REGEX.test(before);
      if (!regex) take(char, true);
      else {
        let end = index + 1;
        let inClass = false;
        while (end < source.length && source[end] !== "\n") {
          const at = source[end];
          if (at === "\\") end += 2;
          else {
            if (at === "[") inClass = true;
            else if (at === "]") inClass = false;
            else if (at === "/" && !inClass) break;
            end += 1;
          }
        }
        take(source.slice(index, end + 1), false);
      }
    } else take(char, true);
  }
  return { code, comments };
}

const SUPPRESSION = /@ts-(ignore|nocheck|expect-error)\b/;
const LINT_OFF = /\b(eslint-disable|oxlint-disable|biome-ignore|deno-lint-ignore)\b/;

const PATTERNS: readonly { readonly kind: Kind; readonly pattern: RegExp }[] = [
  { kind: "double-cast", pattern: /\bas\s+unknown\s+as\b/g },
  // `any` in a type position: after a colon, a bracket, a comma, a bar, an arrow, `as`, `extends`, `keyof` and the like.
  {
    kind: "any",
    pattern: /(?<=(?:[:<,|&([=]|=>|\b(?:as|extends|keyof|is|readonly|infer))\s*)any\b(?!\s*[:(.])/g,
  },
  // `as T`, but not `as const`, not the `as` of an import or export, not `as unknown as`.
  { kind: "cast", pattern: /(?<![.\w$])as\s+(?!const\b|unknown\s+as\b)[A-Za-z_$({[<'"`\d-]/g },
  // `<T>value` in a .ts file.
  {
    kind: "cast",
    pattern: /(?<=[=(,:?[!&|]\s*|\breturn\s+)<[A-Za-z_$][\w$.<>,\s[\]|&]*>\s*(?=[\w$({[])/g,
  },
  // Postfix `!`: after a name, a closing bracket or a closing parenthesis, and not part of `!=`.
  { kind: "non-null", pattern: /(?<=[\w$)\]])!(?!=)(?=\s*[.[)\],;:?}]|\s*$)/gm },
];

const IMPORT_EXPORT_AS =
  /^\s*(import|export)\b[^;]*$|^\s*[\w$\s,*]*\bas\s+[\w$]+\s*,?\s*$|\{[^}]*\bas\s+[\w$]+[^}]*\}\s*(from\b|;|$)/;

function scanFile(file: string, shown: string): Place[] {
  const source = readFileSync(file, "utf8");
  const { code, comments } = lex(source);
  const sourceLines = source.split("\n");
  const codeLines = code.split("\n");
  const places: Place[] = [];
  const add = (kind: Kind, line: number): void => {
    places.push({
      kind,
      file: shown,
      line,
      text: (sourceLines[line - 1] ?? "").trim().slice(0, 160),
    });
  };

  for (const comment of comments) {
    if (SUPPRESSION.test(comment.text)) add("suppression", comment.line);
    if (LINT_OFF.test(comment.text)) add("lint-off", comment.line);
  }

  const isTsx = file.endsWith("x");
  for (const [lineIndex, lineText] of codeLines.entries()) {
    const taken = new Set<number>();
    for (const [patternIndex, { kind, pattern }] of PATTERNS.entries()) {
      if (patternIndex === 3 && isTsx) continue; // angle-bracket assertions do not exist in .tsx
      pattern.lastIndex = 0;
      for (const match of lineText.matchAll(pattern)) {
        const at = match.index;
        if (kind === "cast" && patternIndex === 2) {
          if (IMPORT_EXPORT_AS.test(lineText)) continue;
          if (taken.has(at)) continue;
        }
        if (kind === "double-cast") {
          // Mark the two `as` of the double cast so they are not counted again as casts.
          taken.add(at);
          taken.add(at + match[0].lastIndexOf("as"));
        }
        add(kind, lineIndex + 1);
      }
    }
  }
  return places;
}

/** A count of zero for every kind, in the order of KINDS. */
function zeroCounts(): Counts {
  return { any: 0, cast: 0, "double-cast": 0, "non-null": 0, suppression: 0, "lint-off": 0 };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function countsOf(places: readonly Place[]): Counts {
  const counts = zeroCounts();
  for (const place of places) counts[place.kind] += 1;
  return counts;
}

function readBaseline(path: string): Counts {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new InputError(
      `cannot read the baseline ${path}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const counts = isRecord(parsed) ? parsed.counts : undefined;
  if (!isRecord(counts)) throw new InputError(`${path} has no "counts" object`);
  const result = zeroCounts();
  for (const kind of KINDS) {
    const value = counts[kind];
    if (value === undefined) continue;
    if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
      throw new InputError(`${path}: counts.${kind} must be a whole number`);
    }
    result[kind] = value;
  }
  return result;
}

function main(): number {
  const argv = process.argv.slice(2);
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(USAGE);
    return 0;
  }
  const paths: string[] = [];
  let baselinePath: string | undefined;
  let update = false;
  let json = false;
  let list = false;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === undefined) break;
    if (arg === "--update") update = true;
    else if (arg === "--json") json = true;
    else if (arg === "--list") list = true;
    else if (arg === "--baseline") {
      const value = argv[index + 1];
      if (value === undefined) throw new InputError("--baseline needs a file");
      baselinePath = resolve(value);
      index += 1;
    } else if (arg.startsWith("--")) throw new InputError(`unknown argument ${arg}`);
    else paths.push(arg);
  }
  if (update && baselinePath === undefined)
    throw new InputError("--update needs --baseline <file>");
  if (paths.length === 0) paths.push(".");

  const files: string[] = [];
  for (const path of paths) {
    const full = resolve(path);
    if (!existsSync(full)) throw new InputError(`${path} does not exist`);
    collect(full, files);
  }
  if (files.length === 0)
    throw new InputError(`no .ts, .tsx, .mts or .cts file under ${paths.join(", ")}`);

  const places = files.flatMap((file) => scanFile(file, relative(process.cwd(), file) || file));
  const counts = countsOf(places);

  let baseline: Counts | undefined;
  if (baselinePath !== undefined && existsSync(baselinePath)) baseline = readBaseline(baselinePath);
  else if (baselinePath !== undefined && !update)
    throw new InputError(`the baseline ${baselinePath} does not exist. Create it with --update`);

  const grown = baseline === undefined ? [] : KINDS.filter((kind) => counts[kind] > baseline[kind]);

  if (update && baselinePath !== undefined) {
    writeFileSync(baselinePath, `${JSON.stringify({ counts }, null, 2)}\n`);
  }

  const failed = !update && grown.length > 0;
  if (json) {
    console.log(
      JSON.stringify(
        {
          files: files.length,
          counts,
          baseline: baseline ?? null,
          grown: update ? [] : grown,
          places: list || failed ? places : undefined,
        },
        null,
        2,
      ),
    );
  } else {
    console.log(`${files.length} file(s)`);
    for (const kind of KINDS) {
      const allowed = baseline === undefined ? "" : `  (baseline ${baseline[kind]})`;
      const mark = !update && grown.includes(kind) ? "  GREW" : "";
      console.log(`${kind.padEnd(12)} ${String(counts[kind]).padStart(5)}${allowed}${mark}`);
    }
    const shown = list
      ? places
      : failed
        ? places.filter((place) => grown.includes(place.kind))
        : [];
    for (const place of shown)
      console.log(`${place.kind.padEnd(12)} ${place.file}:${place.line}  ${place.text}`);
    if (update) console.log(`baseline written to ${baselinePath}`);
    else if (failed)
      console.log(
        `${grown.join(", ")} grew above the baseline. Remove the new ones, or record the decision and run with --update.`,
      );
  }
  return failed ? 1 : 0;
}

try {
  process.exit(main());
} catch (error) {
  if (error instanceof InputError) {
    console.error(`input error: ${error.message}\n\n${USAGE}`);
    process.exit(2);
  }
  throw error;
}
