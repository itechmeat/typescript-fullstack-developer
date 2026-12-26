#!/usr/bin/env bun
/**
 * Compares the values of a DESIGN.md with the tokens of the CSS that ships,
 * in the light and in the dark theme. The linter of the format looks at the
 * file alone; this looks at whether it is still true.
 *
 *   bun design-md-check.ts <DESIGN.md> --css <file> [--css <file>...] [--json]
 *
 * What it reads from the front matter, and the token it looks for:
 *   colors.<name>              --<name>, --color-<name>
 *   colors.light.<name>        the same, in the light theme only
 *   colors.dark.<name>         the same, in the dark theme only
 *   colors.<group>.<name>      --<group>-<name>, --color-<group>-<name>
 *   rounded.<name>             --radius-<name>, --rounded-<name>; DEFAULT is --radius
 *   spacing.<name>             --space-<name>, --spacing-<name>
 *   motion.<name>.duration     --duration-<name>
 *   motion.<name>.easing       --ease-<name>, --easing-<name>
 *   typography.<name>.fontSize    --text-<name>, --font-size-<name>
 *   typography.<name>.fontFamily  --font-<name>
 *   typography.<name>.lineHeight  --leading-<name>, --line-height-<name>
 * Other keys of motion and typography are not read, also not a time that stands
 * at motion.<name> itself.
 * A name in camel case is also looked for with hyphens. `{colors.x}` refers
 * to a value of the file. A value outside the groups `light` and `dark`
 * holds for the light theme, and for the dark one when the file has no dark
 * value of that name.
 *
 * What it reports as wrong:
 *   differs   the token has another value. Colours are the same when their
 *             distance in OKLab is below 0.005, sizes and times when they are
 *             the same after calc() and with 1rem = 16px. For a token that
 *             is a clamp() any size from its lowest to its highest is right
 *   missing   no stylesheet has the token in that theme. Typography is
 *             compared where a token exists, because its sizes often are none
 *   broken    a value of the file that is no colour, size or time (12px as a
 *             duration, although the CSS may say the same), a name without a
 *             value (YAML reads an unquoted #fff as a comment), a list or a
 *             yes/no where a value belongs, or a reference that leads nowhere.
 *             A plain number is compared with a plain number
 *
 * The theme of a scheme is the first one the CSS has for it. Themes behind
 * another class or attribute are named and not compared. When the CSS has one
 * theme for all, the dark values of the file are compared with that one.
 *
 * What it lists and does not count as wrong:
 *   unread    a token whose value cannot be computed here, with the reason
 *   unlisted  the colour tokens of the CSS that are roles (light and dark
 *             differ) and that the file does not name, in one line
 *
 * It fails closed: a file without front matter, without a value, or whose
 * values could not be compared with a single token is an input error.
 *
 * Exit codes:
 *   0  every value that could be compared agrees
 *   1  at least one value differs, is missing or is broken
 *   2  input error (bad argument, a file that cannot be read, nothing to
 *      compare)
 *
 * Needs: Bun. Reads the named files and what they import; writes nothing.
 */

import {
  distance,
  parseColour,
  readSource,
  readThemes,
  type Colour,
  type Scheme,
  type Theme,
} from "../css/css-colour.ts";
import { InputError, messageOf, readText, splitTop } from "../css/css-source.ts";

const USAGE = `Usage: bun design-md-check.ts <DESIGN.md> --css <file> [--css <file>...] [--json]

Compares the colours, corners, spaces and times of a DESIGN.md with the tokens
of the stylesheets, in the light and in the dark theme.

  <DESIGN.md>   the file with the front matter
  --css <file>  a stylesheet with tokens; may be given more than once
  --json        print the findings as JSON
  --help        print this text

Exit codes: 0 they agree, 1 something differs, is missing or broken, 2 input error.`;

/** Two colours closer than this are one: an 8-bit hex value is up to 0.003 away. */
const SAME_COLOUR = 0.005;

const SCHEMES: readonly Scheme[] = ["light", "dark"];

export type Kind = "colour" | "length" | "time" | "text";

/** One value of the file, with the tokens it may stand for. */
export interface Entry {
  /** `colors.dark.primary` */
  readonly path: string;
  readonly text: string;
  readonly kind: Kind;
  readonly tokens: readonly string[];
  readonly schemes: readonly Scheme[];
  /** A token that does not exist is no fault. */
  readonly optional: boolean;
}

export interface Finding {
  readonly level: "wrong" | "note";
  readonly check: "differs" | "missing" | "broken" | "unread" | "unlisted";
  readonly path: string;
  readonly message: string;
}

/** A token of one theme: its text after var(), and its colour when it is one. */
export interface Token {
  readonly value: string | null;
  readonly colour: Colour | null;
  readonly reason: string | null;
}
/** The tokens of each scheme the CSS has. */
export type Themes = ReadonlyMap<Scheme, ReadonlyMap<string, Token>>;

type Tree = Readonly<Record<string, unknown>>;
const isTree = (value: unknown): value is Tree =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The front matter of a file: the YAML between the first line `---` and the next. */
export function frontMatter(source: string): Tree {
  const match = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(source);
  if (match === null) throw new InputError("the file has no front matter between two lines ---");
  let tree: unknown;
  try {
    tree = Bun.YAML.parse(match[1] ?? "");
  } catch (error) {
    throw new InputError(`the front matter is not YAML: ${messageOf(error)}`);
  }
  if (!isTree(tree)) throw new InputError("the front matter has no keys");
  return tree;
}

const kebab = (name: string) => name.replaceAll(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();

/** `--a-b` and, for a name in camel case, `--a-b` with hyphens. */
function named(prefixes: readonly string[], path: readonly string[]): string[] {
  const parts = path.filter((part) => part !== "DEFAULT");
  const forms = [...new Set([parts.join("-"), parts.map(kebab).join("-")])];
  return forms.flatMap((form) =>
    prefixes.map((prefix) => `--${[prefix, form].filter((part) => part !== "").join("-")}`),
  );
}

/** The leaves of a tree with their paths; null for one that is no text and no number. */
function leaves(tree: unknown, path: readonly string[] = []): [readonly string[], string | null][] {
  if (isTree(tree))
    return Object.entries(tree).flatMap(([name, value]) => leaves(value, [...path, name]));
  // A group without anything in it has lost no value.
  if (path.length === 0 && (tree === undefined || tree === null)) return [];
  return [[path, typeof tree === "string" || typeof tree === "number" ? String(tree) : null]];
}

const isScheme = (name: string | undefined): name is Scheme => name === "light" || name === "dark";

/** Follows `{group.name}`; null when it leads nowhere or in a circle. */
function follow(tree: Tree, text: string, seen: readonly string[] = []): string | null {
  const reference = /^\{([^{}]+)\}$/.exec(text.trim())?.[1];
  if (reference === undefined) return text.trim();
  if (seen.includes(reference)) return null;
  let value: unknown = tree;
  for (const part of reference.split(".")) value = isTree(value) ? value[part] : undefined;
  return typeof value === "string" || typeof value === "number"
    ? follow(tree, String(value), [...seen, reference])
    : null;
}

const TYPOGRAPHY: Readonly<Record<string, readonly [Kind, readonly string[]]>> = {
  fontSize: ["length", ["text", "font-size"]],
  fontFamily: ["text", ["font"]],
  lineHeight: ["length", ["leading", "line-height"]],
};
const MOTION: Readonly<Record<string, readonly [Kind, readonly string[]]>> = {
  duration: ["time", ["duration"]],
  easing: ["text", ["ease", "easing"]],
};

/** Every value of the front matter that stands for a token. */
export function entriesOf(tree: Tree): { entries: Entry[]; findings: Finding[] } {
  const entries: Entry[] = [];
  const findings: Finding[] = [];
  const broken = (path: string, message: string) => {
    findings.push({ level: "wrong", check: "broken", path, message });
  };
  const add = (path: string, text: string | null, entry: Omit<Entry, "path" | "text">) => {
    const value = text === null ? null : follow(tree, text);
    if (text === null)
      broken(path, 'has no text and no number; a colour needs quotes, as in "#fff"');
    else if (value === null) broken(path, `${text} leads nowhere`);
    else entries.push({ path, text: value, ...entry });
  };

  const colours = leaves(tree["colors"]);
  const dark = new Set(
    colours.filter(([path]) => path[0] === "dark").map(([path]) => path.slice(1).join(".")),
  );
  for (const [path, text] of colours) {
    const [first] = path;
    const own = isScheme(first) ? path.slice(1) : path;
    const at = ["colors", ...path].join(".");
    if (own.length === 0) {
      broken(at, "is a group of colours, not a value");
      continue;
    }
    add(at, text, {
      kind: "colour",
      tokens: named(["", "color"], own),
      schemes: isScheme(first)
        ? [first]
        : SCHEMES.filter((scheme) => scheme === "light" || !dark.has(own.join("."))),
      optional: false,
    });
  }
  for (const [group, prefixes] of [
    ["rounded", ["radius", "rounded"]],
    ["spacing", ["space", "spacing"]],
  ] as const)
    for (const [path, text] of leaves(tree[group]))
      add([group, ...path].join("."), text, {
        kind: "length",
        tokens: named(prefixes, path),
        schemes: SCHEMES,
        optional: false,
      });
  for (const [group, properties, optional] of [
    ["motion", MOTION, false],
    ["typography", TYPOGRAPHY, true],
  ] as const)
    for (const [path, text] of leaves(tree[group])) {
      const [kind, prefixes] = properties[path.at(-1) ?? ""] ?? [];
      if (kind === undefined || prefixes === undefined || path.length < 2) continue;
      add([group, ...path].join("."), text, {
        kind,
        tokens: named(prefixes, path.slice(0, -1)),
        schemes: SCHEMES,
        optional,
      });
    }
  return { entries, findings };
}

/** A size or a time as a number and what it counts. */
export interface Amount {
  readonly value: number;
  /** px, ms, another unit, or "" for a plain number. */
  readonly unit: string;
}

const UNITS: Readonly<Record<string, readonly [number, string]>> = {
  px: [1, "px"],
  rem: [16, "px"],
  ms: [1, "ms"],
  s: [1000, "ms"],
};

/** Reads `0.5rem`, `calc(0.5rem * 2 + 1px)`; null for all it does not know, never a guess. */
export function readAmount(text: string): Amount | null {
  const words =
    text.toLowerCase().match(/calc|[()*/+-]|(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?[a-z%]*|\S/g) ?? [];
  let at = 0;
  const factor = (): Amount | null => {
    const word = words[at++];
    if (word === "-" || word === "+") {
      const inner = factor();
      return inner === null ? null : { ...inner, value: word === "-" ? -inner.value : inner.value };
    }
    if (word === "calc" && words[at] === "(") return factor();
    if (word === "(") {
      const inner = sum();
      return words[at++] === ")" ? inner : null;
    }
    const match = /^((?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)([a-z%]*)$/.exec(word ?? "");
    if (match === null) return null;
    const [size, unit] = UNITS[match[2] ?? ""] ?? [1, match[2] ?? ""];
    return { value: Number(match[1]) * size, unit };
  };
  const product = (): Amount | null => {
    let left = factor();
    while (left !== null && (words[at] === "*" || words[at] === "/")) {
      const divides = words[at++] === "/";
      const right = factor();
      if (right === null || (divides ? right.unit !== "" : left.unit !== "" && right.unit !== ""))
        return null;
      left = divides
        ? { value: left.value / right.value, unit: left.unit }
        : { value: left.value * right.value, unit: left.unit === "" ? right.unit : left.unit };
    }
    return left;
  };
  function sum(): Amount | null {
    let left = product();
    while (left !== null && (words[at] === "+" || words[at] === "-")) {
      const sign = words[at++] === "-" ? -1 : 1;
      const right = product();
      if (right === null || right.unit !== left.unit) return null;
      left = { value: left.value + sign * right.value, unit: left.unit };
    }
    return left;
  }
  const amount = sum();
  return amount !== null && at === words.length && Number.isFinite(amount.value) ? amount : null;
}

/** What a value may count, by its kind. A plain number says nothing about it. */
const DIMENSIONS: Readonly<Record<"length" | "time", RegExp>> = {
  length:
    /^(?:|%|px|cm|mm|q|in|pt|pc|r?(?:em|ex|ch|cap|ic|lh)|[dsl]?v(?:w|h|i|b|min|max)|cq(?:w|h|i|b|min|max))$/,
  time: /^(?:|ms)$/,
};

const plain = (text: string) =>
  text
    .toLowerCase()
    .replaceAll(/["']/g, "")
    .replaceAll(/\s*,\s*/g, ",")
    .replaceAll(/\s+/g, " ")
    .trim();

/** Two colours are the same when neither the eye nor the layer below can tell. */
const isSameColour = (one: Colour, two: Colour) =>
  distance(one, two) < SAME_COLOUR && Math.abs(one.opacity - two.opacity) < SAME_COLOUR;

const isSameAmount = (one: Amount, two: Amount) =>
  (one.unit === two.unit || (one.value === 0 && two.value === 0)) &&
  Math.abs(one.value - two.value) < 0.01;

/** The lowest and the highest size of a token: the ends of a clamp(), else twice the same. */
function rangeOf(value: string): readonly [Amount | null, Amount | null] {
  const inner = /^clamp\((.*)\)$/is.exec(value.trim())?.[1];
  if (inner === undefined) return [readAmount(value), readAmount(value)];
  const parts = splitTop(inner, /,/);
  const [low, , high] = parts;
  if (parts.length !== 3 || low === undefined || high === undefined) return [null, null];
  const ends = [readAmount(low), readAmount(high)] as const;
  return ends[0]?.unit === ends[1]?.unit ? ends : [null, null];
}

type Verdict = "same" | "differs" | { readonly unread: string };

const verdictOf = (same: boolean): Verdict => (same ? "same" : "differs");

/** Compares one value with one token; null when the value of the file is none. */
function judge({ kind, text }: Entry, { value, colour, reason }: Token): Verdict | null {
  if (kind === "colour") {
    const own = parseColour(text);
    if (own === null) return null;
    return colour === null
      ? { unread: reason ?? "is no colour" }
      : verdictOf(isSameColour(own, colour));
  }
  if (value === null) return { unread: reason ?? "has no value" };
  if (kind === "text") return verdictOf(plain(text) === plain(value));
  const own = readAmount(text);
  if (own === null || !DIMENSIONS[kind].test(own.unit)) return null;
  const [low, high] = rangeOf(value);
  if (low === null || high === null) return { unread: `${value} cannot be computed` };
  return verdictOf(
    isSameAmount(own, low) ||
      isSameAmount(own, high) ||
      (own.unit === low.unit && own.value > low.value && own.value < high.value),
  );
}

/** Compares the entries with the tokens. `compared` counts the decided pairs. */
export function compare(
  entries: readonly Entry[],
  themes: Themes,
): { readonly findings: readonly Finding[]; readonly compared: number } {
  const findings: Finding[] = [];
  let compared = 0;
  for (const entry of entries) {
    const { path, text, tokens, optional } = entry;
    // In a CSS with one theme a value for both themes is asked once, a dark value all the same.
    const both = entry.schemes.length > 1;
    const schemes = entry.schemes.filter((scheme) => !both || themes.has(scheme));
    for (const scheme of schemes) {
      const theme = themes.get(scheme) ?? themes.get("light") ?? themes.get("dark");
      const name = tokens.find((token) => theme?.has(token) === true);
      const token = name === undefined ? undefined : theme?.get(name);
      const verdict = judge(entry, token ?? { value: null, colour: null, reason: null });
      if (verdict === null) {
        findings.push({
          level: "wrong",
          check: "broken",
          path,
          message: `"${text}" is no ${entry.kind}`,
        });
        break;
      }
      if (name === undefined || token === undefined) {
        if (!optional)
          findings.push({
            level: "wrong",
            check: "missing",
            path,
            message: `${scheme}: no token ${tokens.join(" or ")}`,
          });
      } else if (typeof verdict === "object")
        findings.push({
          level: "note",
          check: "unread",
          path,
          message: `${scheme}: ${name}: ${verdict.unread}`,
        });
      else {
        compared++;
        if (verdict === "differs")
          findings.push({
            level: "wrong",
            check: "differs",
            path,
            message: `${scheme}: the file has ${text}, ${name} is ${token.colour?.hex ?? token.value ?? "another"}`,
          });
      }
    }
  }
  const known = new Set(entries.flatMap(({ tokens }) => tokens));
  const [light, dark] = [themes.get("light"), themes.get("dark")];
  const unlisted = [...(light ?? [])].flatMap(([name, { colour }]) => {
    const other = dark?.get(name)?.colour ?? null;
    const isRole = colour !== null && other !== null && !isSameColour(colour, other);
    return isRole && !known.has(name) ? [name] : [];
  });
  if (unlisted.length > 0)
    findings.push({
      level: "note",
      check: "unlisted",
      path: "colors",
      message: `not in the file: ${unlisted.join(", ")}`,
    });
  return { findings, compared };
}

interface Options {
  file: string;
  readonly css: string[];
  json: boolean;
  help: boolean;
}

function parseArgs(argv: readonly string[]): Options {
  const options: Options = { file: "", css: [], json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? "";
    if (arg === "--css") {
      const next = argv[++i];
      if (next === undefined || next === "" || next.startsWith("--"))
        throw new InputError("--css needs a file");
      options.css.push(next);
    } else if (arg === "--json") options.json = true;
    else if (arg === "--help" || arg === "-h") options.help = true;
    else if (arg.startsWith("-")) throw new InputError(`unknown argument: ${arg}`);
    else if (options.file === "") options.file = arg;
    else throw new InputError(`one DESIGN.md at a time: ${arg}`);
  }
  if (options.help) return options;
  if (options.file === "") throw new InputError("give the DESIGN.md");
  if (options.css.length === 0) throw new InputError("give the stylesheet with the tokens: --css");
  return options;
}

function run({ file, css, json }: Options): number {
  const { entries, findings: broken } = entriesOf(frontMatter(readText(file)));
  if (entries.length === 0 && broken.length === 0)
    throw new InputError(`${file} has no colour, corner, space or time to compare`);
  const report = readThemes(readSource(css));
  // By name first: without `color-scheme` the browser calls a dark page light.
  const used: Readonly<Record<Scheme, Theme | undefined>> = {
    light: report.themes.find(({ scheme }) => scheme === "light"),
    dark:
      report.themes.find(({ name }) => name === "dark") ??
      report.themes.find(({ scheme }) => scheme === "dark"),
  };
  const themes: Themes = new Map(
    SCHEMES.flatMap((scheme) => {
      const tokens = used[scheme]?.tokens;
      return tokens === undefined ? [] : [[scheme, tokens] as const];
    }),
  );
  const others = report.themes
    .filter((theme) => theme !== used.light && theme !== used.dark)
    .map(({ name }) => name);
  const { findings, compared } = compare(entries, themes);
  const all = [...broken, ...findings];
  if (compared === 0 && !all.some(({ check }) => check === "broken"))
    throw new InputError(
      `no value of ${file} has a token in ${css.join(", ")}: are the names those of the CSS?`,
    );
  const wrong = all.filter(({ level }) => level === "wrong").length;
  if (json) console.log(JSON.stringify({ compared, otherThemes: others, findings: all }, null, 2));
  else {
    for (const { level, check, path, message } of all)
      console.log(`${level.padEnd(5)}  ${check.padEnd(8)}  ${path}  ${message}`);
    if (themes.size === 1) console.log("the CSS has one theme");
    if (others.length > 0) console.log(`not compared: the themes ${others.join(", ")}`);
    for (const { file: where, line, rule } of report.unread)
      console.log(`not compared: ${where}:${line} ${rule}`);
    console.log(`${wrong === 0 ? "ok" : `${wrong} wrong`}: ${compared} values compared`);
  }
  return wrong === 0 ? 0 : 1;
}

function main(): number {
  try {
    const options = parseArgs(process.argv.slice(2));
    if (options.help) {
      console.log(USAGE);
      return 0;
    }
    return run(options);
  } catch (error) {
    console.error(`design-md-check: ${messageOf(error)}`);
    console.error(`\n${USAGE}`);
    return 2;
  }
}

if (import.meta.main) process.exit(main());
