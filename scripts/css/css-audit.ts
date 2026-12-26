#!/usr/bin/env bun
/**
 * Checks the stylesheets of a project, and the styles in its scripts,
 * against the rules of the topic `css`: layers declared and used by name,
 * colours and durations from tokens, focus kept visible, motion that
 * respects reduced motion, logical properties, no breakpoint ladder, no
 * !important, no fixed heights, no width that ignores the scroll bar, a
 * body that stays no scroll container, font families from tokens, no
 * unknown properties, no CSS-in-JS runtime and no styles written by scripts.
 *
 *   bun css-audit.ts [paths...] [--root <dir>] [--fail-on error|warning|none]
 *                    [--rules <file>] [--json]
 *
 * paths      files or folders. Default: src/ of the current folder. Folders
 *            named node_modules, dist, build, coverage, out and folders that
 *            start with a dot are skipped. CSS: .css. Code: .ts .tsx .js
 *            .jsx, except declaration files and tests (*.test.*, *.spec.*):
 *            a test may set styles to build the case it checks.
 * --root     start in this folder: the default paths, the paths and files
 *            named here and what is read next to the project count from it.
 * --fail-on  the lowest severity that makes the exit code 1. Default: error.
 * --rules    the rule file. Default: assets/css/audit-rules.json of this
 *            skill. Unknown properties are read from
 *            assets/css/known-properties.json next to it.
 * --json     print one JSON object with every finding. The text prints the fix
 *            of a rule once, and of more than five findings of one rule in
 *            one file only the lines.
 *
 * Token file: a file whose name contains "tokens", or any rule inside
 * `@layer tokens`. Literal colours and durations are allowed there, and in a
 * custom property that a global stylesheet declares for a whole theme: on
 * :root, html, body or a theme class or attribute alone, or in `@theme`.
 *
 * Project rules (reduced motion, color-scheme, layer order, registered
 * properties, the overflow of html and body) look at all scanned files
 * together: scan the whole style folder, not one file, or they report what
 * another file provides.
 *
 * A finding is accepted on purpose with a comment on its line or, alone, on
 * the line above: `css-audit-ignore <rule-id>: <reason>`. A marker without a
 * rule or a reason is itself an error (rule `ignore-without-reason`) and silences
 * nothing. A marker that silences no finding is an error too (rule
 * `ignore-unused`): the exception it records no longer applies.
 *
 * A raw value equal to a token is reported (rule `raw-value-has-token`)
 * only when the token and the property belong to one family, read from
 * the names: type (`--text-*`, `--step-*`, `--font-size-*`) on font-size
 * and font; space (`--space-*`, `--spacing-*`, `--gap-*`, `--size-*`) on
 * margins, paddings, gaps, insets and sizes; radius (`--radius*`) on
 * border-radius; duration (`--duration-*`, `--delay-*`) on transitions and
 * animations. A custom property belongs to the family its name names
 * (`--card-padding` is space). A token or a property of no family gets no
 * suggestion. Colour tokens are the rule `raw-colour`.
 *
 * The width of the viewport (rule `full-viewport-width`): 100vw, also as dvw,
 * svw, lvw or vi, as a width or a smallest width, alone or as a part of
 * max(). Not reported: a value that a min(), a clamp(), a subtraction or a
 * largest width of the same selector caps, unless that is the viewport or more;
 * a fixed box, a dialog, a popover and a backdrop, also a class or an id that
 * ends in such a name, which widen no page; ::before, ::after and keyframes; a
 * project whose html or body cuts sideways overflow. A cap or a fixed position
 * inside a query says nothing about a width outside all queries. Two different
 * queries are not compared: with the width in one and the cap in another,
 * nothing is reported. Not seen: margins of calc(50% - 50vw), a grid column or
 * a flex basis of 100vw, and a parent that cuts the element off (accept the
 * finding there).
 *
 * The overflow of the page (rule `body-scroll-container`): overflow hidden
 * sideways on body is reported only when html has an overflow of its own in
 * the same media query or outside all. Alone, the value goes to the viewport
 * and body stays no scroll container. Not reported: a page that does not
 * scroll (overflow hidden or clip on html), and a body with a height, which scrolls
 * itself.
 *
 * Font families (rule `literal-font-family`): a named family in font-family
 * or font outside the token file, in any rule but @font-face; a list of only
 * generic families where the selector is not of elements alone and the rule is
 * in no reset (a layer or a file named reset, base, normalize or preflight).
 * Not reported: the fallbacks inside var(), generic families after a var(), a
 * system font, a font of size 0 and the families of icon fonts.
 *
 * The audit reads the text; it does not render. It cannot see a rule that
 * a later layer or a more specific selector overrides. Read each finding.
 * In scripts it reads the object literals of a JSX `style={...}` and writes
 * through `.style`; a style object declared elsewhere, built by a call or
 * passed to createElement, and an alias of `.style`, are not seen. Inline
 * styles are not reported where there is no stylesheet: in files that import
 * React Native, Expo, an e-mail, PDF or image renderer. A script
 * it loses its place in is named on stderr (`unread` in the JSON).
 *
 * Exit codes:
 *   0  no finding at or above the --fail-on severity
 *   1  at least one finding at or above it (each is listed)
 *   2  input error: a missing or unreadable path, no file to check, a rule
 *      file that is invalid, misses a rule or names an unknown one, a bad
 *      argument
 *
 * Needs only Bun. It reads files and changes nothing.
 */

import { readFileSync, statSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";

import {
  collectFiles,
  InputError,
  inside,
  locator,
  messageOf,
  parse,
  readCode,
  readText,
  splitTop,
  type Block,
  type Code,
  type Comment,
  type Declaration,
  type Sheet,
} from "./css-source.ts";

const USAGE = `Usage: bun css-audit.ts [paths...] [--root <dir>] [--fail-on error|warning|none] [--rules <file>] [--json]

Checks stylesheets and the styles in scripts against the rules of the topic
css: layers, tokens, focus, reduced motion, logical properties, breakpoint
ladders, !important, fixed heights, 100vw, the overflow of the page, font
families, unknown properties, CSS-in-JS.

Examples:
  bun css-audit.ts                     audit src/ of the current project
  bun css-audit.ts src/styles --json   one folder, JSON output
  bun css-audit.ts --fail-on warning   fail on warnings too

Exit codes: 0 nothing at or above --fail-on, 1 findings, 2 input error.`;

type Severity = "error" | "warning";
type Level = Severity | "none";
const RANK: Record<Level, number> = { warning: 1, error: 2, none: 3 };

interface RuleMeta {
  readonly id: string;
  readonly severity: Severity | "off";
  readonly message: string;
  readonly fix: string;
  readonly reference: string;
}

interface Parameters {
  readonly maxZIndex: number;
  readonly maxDepth: number;
  readonly ladderSize: number;
  readonly tokenFiles: string;
  readonly tokenLayer: string;
  readonly componentLayer: string;
  readonly layoutProperties: readonly string[];
  readonly physicalInline: Readonly<Record<string, string>>;
  readonly physicalValues: Readonly<Record<string, readonly string[]>>;
  readonly allowedColourWords: readonly string[];
  readonly systemColours: readonly string[];
  readonly namedColours: readonly string[];
  readonly colourProperties: readonly string[];
  readonly cssInJsPackages: readonly string[];
}

interface Finding {
  readonly rule: string;
  readonly severity: Severity;
  readonly file: string;
  readonly line: number;
  readonly column: number;
  readonly message: string;
  readonly fix: string;
  readonly reference: string;
}

interface CssFile {
  readonly shown: string;
  readonly source: string;
  readonly sheet: Sheet;
  readonly isModule: boolean;
  readonly isTokenFile: boolean;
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

function parseArgs(argv: readonly string[]): {
  paths: string[];
  failOn: Level;
  rules: string;
  json: boolean;
} {
  const paths: string[] = [];
  let failOn: Level = "error";
  let rules = join(import.meta.dir, "..", "..", "assets", "css", "audit-rules.json");
  let json = false;
  enterRoot(argv);
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] ?? "";
    if (arg === "--root") index += 1;
    else if (arg === "--json") json = true;
    else if (arg === "--fail-on") {
      const value = argv[++index];
      if (value !== "error" && value !== "warning" && value !== "none")
        throw new InputError("--fail-on needs error, warning or none");
      failOn = value;
    } else if (arg === "--rules") {
      const value = argv[++index];
      if (value === undefined) throw new InputError("--rules needs a file");
      rules = resolve(value);
    } else if (arg.startsWith("--")) throw new InputError(`unknown option ${arg}`);
    else paths.push(resolve(arg));
  }
  if (paths.length === 0) paths.push(resolve("src"));
  return { paths, failOn, rules, json };
}

const IGNORE_WITHOUT_REASON: RuleMeta = {
  id: "ignore-without-reason",
  severity: "error",
  message: "An ignore marker without a rule or a reason",
  fix: "Write css-audit-ignore <rule-id>: <why this finding is accepted>",
  reference: "references/css/tooling.md",
};

const IGNORE_UNUSED: RuleMeta = {
  id: "ignore-unused",
  severity: "error",
  message: "An ignore marker that silences no finding on its line or the next",
  fix: "Remove the marker: the exception it records no longer applies",
  reference: "references/css/tooling.md",
};

/** Every rule the script checks: a rule file must name each of them, and no other. */
const RULE_IDS: readonly string[] = [
  "important",
  "outline-none",
  "focus-not-visible",
  "hover-without-media",
  "transition-all",
  "transition-layout",
  "physical-inline",
  "px-font-size",
  "viewport-query-in-module",
  "breakpoint-ladder",
  "fixed-height",
  "vh-unit",
  "full-viewport-width",
  "body-scroll-container",
  "z-index-war",
  "raw-colour",
  "raw-value-has-token",
  "literal-duration",
  "literal-font-family",
  "scroll-timeline-without-query",
  "reduced-motion-missing",
  "light-dark-without-scheme",
  "registered-freezes",
  "layer-order-missing",
  "undeclared-layer",
  "module-order-missing",
  "module-outside-layer",
  "id-selector",
  "deep-selector",
  "nested-has",
  "invalid-before-input",
  "unknown-property",
  "unbalanced",
  "css-in-js",
  "inline-style",
  "style-assignment",
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === "string");
}

function isRuleMeta(value: unknown): value is RuleMeta {
  if (!isRecord(value)) return false;
  const { id, severity, message, fix, reference } = value;
  return (
    typeof id === "string" &&
    (severity === "error" || severity === "warning" || severity === "off") &&
    typeof message === "string" &&
    typeof fix === "string" &&
    typeof reference === "string"
  );
}

function isParameters(value: unknown): value is Parameters {
  if (!isRecord(value)) return false;
  const { physicalInline, physicalValues } = value;
  return (
    typeof value["maxZIndex"] === "number" &&
    typeof value["maxDepth"] === "number" &&
    typeof value["ladderSize"] === "number" &&
    typeof value["tokenFiles"] === "string" &&
    typeof value["tokenLayer"] === "string" &&
    typeof value["componentLayer"] === "string" &&
    isStringArray(value["layoutProperties"]) &&
    isRecord(physicalInline) &&
    Object.values(physicalInline).every((entry) => typeof entry === "string") &&
    isRecord(physicalValues) &&
    Object.values(physicalValues).every(isStringArray) &&
    isStringArray(value["allowedColourWords"]) &&
    isStringArray(value["systemColours"]) &&
    isStringArray(value["namedColours"]) &&
    isStringArray(value["colourProperties"]) &&
    isStringArray(value["cssInJsPackages"])
  );
}

function loadRules(path: string): {
  meta: Map<string, RuleMeta>;
  parameters: Parameters;
  known: Set<string>;
} {
  let parsed: unknown;
  let known: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8"));
    known = JSON.parse(readFileSync(join(dirname(path), "known-properties.json"), "utf8"));
  } catch (error) {
    throw new InputError(`cannot read the rules: ${messageOf(error)}`);
  }
  const rules = isRecord(parsed) ? parsed["rules"] : undefined;
  const parameters = isRecord(parsed) ? parsed["parameters"] : undefined;
  const properties = isRecord(known) ? known["properties"] : undefined;
  if (
    !Array.isArray(rules) ||
    typeof parameters !== "object" ||
    parameters === null ||
    !Array.isArray(properties)
  ) {
    throw new InputError("the rule file has no rules or parameters");
  }
  if (!rules.every(isRuleMeta) || !isParameters(parameters) || !isStringArray(properties))
    throw new InputError("the rule file has a rule, a parameter or a property of the wrong shape");
  const meta = new Map(rules.map((rule) => [rule.id, rule]));
  const wrong = [...new Set([...RULE_IDS, ...meta.keys()])].filter(
    (id) => !meta.has(id) || !RULE_IDS.includes(id),
  );
  if (wrong.length > 0)
    throw new InputError(
      `the rule file misses or misspells a rule (switch one off with "severity": "off"): ${wrong.join(", ")}`,
    );
  meta.set(IGNORE_WITHOUT_REASON.id, IGNORE_WITHOUT_REASON);
  meta.set(IGNORE_UNUSED.id, IGNORE_UNUSED);
  return { meta, parameters, known: new Set(properties) };
}

function withoutParens(text: string): string {
  let depth = 0;
  let out = "";
  for (const char of text) {
    if (char === "(") depth += 1;
    if (depth === 0) out += char;
    if (char === ")") depth = Math.max(0, depth - 1);
  }
  return out;
}

/** At-rules whose blocks hold descriptors or names of their own, not properties. */
const DESCRIPTOR_BLOCKS = new Set([
  "font-face",
  "property",
  "page",
  "counter-style",
  "view-transition",
  "font-feature-values",
  "font-palette-values",
  "function",
  "color-profile",
  // The options of a Tailwind plugin.
  "plugin",
]);
const COLOUR_FUNCTION =
  /(?<![\w-])(rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\((?!\s*from\s+var\()/;
const HEX = /#[0-9a-f]{3,8}\b/;
const CQ_UNIT = /\d(cqi|cqw|cqh|cqb|cqmin|cqmax)\b/i;
const WIDE_KEYWORD = /^(inherit|initial|unset|revert|revert-layer)$/;
const DURATIONS = /(?<![\w-])(?:\d*\.)?\d+m?s\b/g;
const isZero = (number: string): boolean => Number.parseFloat(number) === 0;
const words = (value: string): string[] => withoutParens(value).split(/\s+/).filter(Boolean);
/** A property without its vendor prefix. */
const plainName = (property: string): string => property.replace(/^-(webkit|moz|ms|o)-/, "");

/** How many findings of one rule in one file are printed in full. */
const SHOWN = 5;

function main(argv: readonly string[]): number {
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(USAGE);
    return 0;
  }
  const options = parseArgs(argv);
  const { meta, parameters, known } = loadRules(options.rules);
  const files = listInputs(options.paths);
  const cwd = process.cwd();
  if (files.length === 0)
    throw new InputError(
      `no .css, .ts, .tsx, .js or .jsx file under ${options.paths.map((p) => relative(cwd, p) || ".").join(", ")}`,
    );

  const findings: Finding[] = [];
  const ignores = new Map<string, Marker[]>();
  const add = (
    rule: string,
    file: string,
    position: { line: number; column: number },
    detail = "",
  ): void => {
    const info = meta.get(rule);
    if (info === undefined || info.severity === "off") return;
    const marker = ignores
      .get(file)
      ?.find((m) => m.rule === rule && m.line <= position.line && position.line <= m.last);
    if (marker !== undefined) {
      marker.used = true;
      return;
    }
    findings.push({
      rule,
      severity: info.severity,
      file,
      line: position.line,
      column: position.column,
      message: detail === "" ? info.message : `${info.message}: ${detail}`,
      fix: info.fix,
      reference: info.reference,
    });
  };

  const cssFiles: CssFile[] = [];
  const unread: string[] = [];
  for (const path of files) {
    const shown = relative(cwd, path) || basename(path);
    const text = readText(path);
    const isCss = path.endsWith(".css");
    const read = isCss ? parse(text) : readCode(text, !path.endsWith(".ts"));
    ignores.set(
      shown,
      readIgnores(text, read.comments, (line) =>
        add("ignore-without-reason", shown, { line, column: 1 }),
      ),
    );
    if ("code" in read) {
      if (!read.complete) unread.push(shown);
      checkCode(text, read, shown, parameters, add);
    } else {
      cssFiles.push({
        shown,
        source: text,
        sheet: read,
        isModule: path.endsWith(".module.css"),
        isTokenFile: basename(path).includes(parameters.tokenFiles),
      });
    }
  }

  const tokenValues: TokenValues = new Map();
  const isTokenContext = (file: CssFile, context: readonly Block[]): boolean =>
    file.isTokenFile ||
    inside(context, "layer", new RegExp(`^@layer\\s+${parameters.tokenLayer}\\b`, "i"));
  for (const file of cssFiles) {
    for (const declaration of file.sheet.declarations) {
      if (!declaration.property.startsWith("--") || !isTokenContext(file, declaration.context))
        continue;
      // A value under a media query is not what the token is everywhere.
      if (declaration.context.some((block) => block.kind === "at" && block.atName !== "layer"))
        continue;
      const family = tokenFamily(declaration.property);
      if (family === undefined) continue;
      const value = plainValue(declaration.value.toLowerCase());
      // Hairlines (1px, 2px) are too common to point at a token.
      const hairline = /^-?[0-2](\.0+)?px$/.test(value);
      const values = tokenValues.get(family) ?? new Map<string, string>();
      if (
        /^-?\d*\.?\d+(px|rem|em|ms|s|ch|lh)$/.test(value) &&
        !hairline &&
        !/^-?0+(\.0+)?[a-z]+$/.test(value) &&
        !values.has(value)
      ) {
        values.set(value, declaration.property);
        tokenValues.set(family, values);
      }
    }
  }

  const stopped = cssFiles.some((file) => stopsAllMotion(file.sheet));
  for (const file of cssFiles)
    checkSheet(file, parameters, known, tokenValues, isTokenContext, stopped, add);
  checkProject(cssFiles, parameters, add);
  checkPage(cssFiles, add);
  // A marker that silenced nothing is a stale exception. It is not itself silenceable.
  for (const [file, markers] of ignores) {
    for (const marker of markers) {
      if (marker.used) continue;
      const info = IGNORE_UNUSED;
      findings.push({
        rule: info.id,
        severity: "error",
        file,
        line: marker.line,
        column: 1,
        message: `${info.message}: css-audit-ignore ${marker.rule}`,
        fix: info.fix,
        reference: info.reference,
      });
    }
  }

  findings.sort(
    (a, b) =>
      a.file.localeCompare(b.file) ||
      a.line - b.line ||
      a.column - b.column ||
      a.rule.localeCompare(b.rule),
  );
  const failing = findings.filter((finding) => RANK[finding.severity] >= RANK[options.failOn]);
  const errors = findings.filter((finding) => finding.severity === "error").length;
  const warnings = findings.length - errors;
  if (options.json) {
    console.log(
      JSON.stringify({ files: files.length, errors, warnings, unread, findings }, null, 2),
    );
  } else {
    // The fix of a rule stands under its first finding only, and a file repeats a rule five times at most.
    const explained = new Set<string>();
    const same = Map.groupBy(findings, (f) => `${f.file}:${f.rule}`);
    for (const f of findings) {
      const alike = same.get(`${f.file}:${f.rule}`) ?? [];
      const index = alike.indexOf(f);
      if (index >= SHOWN) continue;
      console.log(`${f.file}:${f.line}:${f.column} ${f.severity} ${f.rule} ${f.message}`);
      if (!explained.has(f.rule)) console.log(`  fix: ${f.fix} [${f.reference}]`);
      explained.add(f.rule);
      const rest = alike.slice(SHOWN).map(({ line }) => line);
      if (index === SHOWN - 1 && rest.length > 0)
        console.log(
          `  and ${rest.length} more ${f.rule} in this file, on lines ${rest.join(", ")}`,
        );
    }
    console.log(`${files.length} file(s), ${errors} error(s), ${warnings} warning(s)`);
  }
  for (const file of unread)
    console.error(`${file}: not read to its end; the styles in it were not all checked`);
  return failing.length > 0 ? 1 : 0;
}

function listInputs(paths: readonly string[]): string[] {
  return collectFiles(paths, [".css", ".ts", ".tsx", ".js", ".jsx"]).filter(
    (file) => !/\.d(\.[\w]+)?\.ts$/.test(file) && !/\.(test|spec)(-d)?\.[jt]sx?$/.test(file),
  );
}

interface Marker {
  readonly line: number;
  /** The last line it covers: the one after its comment only when no code stands beside the comment. */
  readonly last: number;
  readonly rule: string;
  used: boolean;
}

/** The markers in the comments of a file: each reaches its comment and, when that stands alone, the next line. */
function readIgnores(
  source: string,
  comments: readonly Comment[],
  missing: (line: number) => void,
): Marker[] {
  const markers: Marker[] = [];
  const lines = source.split("\n");
  for (const { line: start, endLine, text } of comments) {
    const before = (lines[start - 1] ?? "").split(/\/[*/]/)[0] ?? "";
    const after = /\*\/(.*)$/.exec(lines[endLine - 1] ?? "")?.[1] ?? "";
    // The pair around a comment in JSX is no code; a closing brace of a rule is.
    const last = /^\s*(?:\{\s*\}\s*)?$/.test(before + after) ? endLine + 1 : endLine;
    if (/^[\s/*]*css-audit-ignore[\s*/]*$/.test(text)) missing(start);
    for (const match of text.matchAll(
      /css-audit-ignore\b[ \t]*([\w-]*)\s*(?::((?:(?!css-audit-ignore)[\s\S])*))?/g,
    )) {
      const line = start + text.slice(0, match.index).split("\n").length - 1;
      const rule = match[1] ?? "";
      if (rule === "" && match[2] === undefined) continue; // prose that names the marker
      if (rule === "" || !/[\p{L}\p{N}]/u.test(match[2] ?? "")) missing(line);
      else markers.push({ line, last, rule, used: false });
    }
  }
  return markers;
}

type Family = "type" | "space" | "radius" | "duration";
/** Raw token values by family: value -> token name. */
type TokenValues = Map<Family, Map<string, string>>;

/** The family of a token, from its name; undefined for a token of no family. */
function tokenFamily(name: string): Family | undefined {
  if (/^--(text|step|font-size|fs|type)(-|$)/.test(name)) return "type";
  if (/^--(space|spacing|gap|size|sizes)(-|$)/.test(name)) return "space";
  if (/^--radius(-|$)/.test(name)) return "radius";
  if (/^--(duration|delay)(-|$)/.test(name)) return "duration";
  return undefined;
}

const SPACE_PROPERTY =
  /^(margin|padding|scroll-margin|scroll-padding)(-(top|right|bottom|left|inline|block)(-(start|end))?)?$|^(gap|row-gap|column-gap|inset|inset-(inline|block)(-(start|end))?|top|right|bottom|left|flex-basis|(min-|max-)?(width|height|inline-size|block-size))$/;

/** The family of the values a property takes; a custom property by the words of its name. */
function propertyFamily(property: string): Family | undefined {
  if (property.startsWith("--")) {
    if (/(font-size|text-size|-step\b|-fs\b)/.test(property)) return "type";
    if (/radius/.test(property)) return "radius";
    if (/(duration|delay)/.test(property)) return "duration";
    if (/(padding|margin|gap|inset|space|spacing|size|width|height)/.test(property)) return "space";
    return undefined;
  }
  if (property === "font-size" || property === "font") return "type";
  if (/^border(-(top|bottom|start|end)-(left|right|start|end))?-radius$/.test(property))
    return "radius";
  if (
    /^(transition|transition-duration|transition-delay|animation|animation-duration|animation-delay)$/.test(
      property,
    )
  )
    return "duration";
  if (SPACE_PROPERTY.test(property)) return "space";
  return undefined;
}

type Add = (
  rule: string,
  file: string,
  position: { line: number; column: number },
  detail?: string,
) => void;

/** `.50REM` and `0.5rem`, or `.2s` and `200ms`, are one value. */
function plainValue(text: string): string {
  const match = /^([+-]?(?:\d*\.)?\d+)(m?s|[a-z]+)$/.exec(text);
  if (match === null) return text;
  const seconds = match[2] === "s";
  const number = Number(match[1]) * (seconds ? 1000 : 1);
  return `${Number(number.toFixed(4))}${seconds ? "ms" : match[2]}`;
}

/** How each media feature says yes: by a value, by its bare name, or by the opposite under `not`. */
const GUARDS = {
  hover: [
    /(?<!\bnot\s*)\((any-)?hover(\s*:\s*hover)?\s*\)/,
    /\bnot\s*\((any-)?hover\s*:\s*none\s*\)/,
  ],
  motion: [
    /(?<!\bnot\s*)\(prefers-reduced-motion\s*:\s*no-preference\s*\)/,
    /\bnot\s*\(prefers-reduced-motion(\s*:\s*reduce)?\s*\)/,
  ],
} as const;

/** True when a media query around the code holds only where the feature says yes: in every query of its list. */
function guarded(context: readonly Block[], feature: keyof typeof GUARDS): boolean {
  return context.some((block) => {
    if (block.atName !== "media") return false;
    const list = block.prelude.toLowerCase().replace(/^@media/, "");
    return list.split(",").every((query) => {
      const text = query.replace(/\(\s+/g, "(").replace(/\bnot\s+all\s+and\b/, "not");
      if (/\bor\b|\bnot\s*\(\s*\(|\bnot\s+[a-z]/.test(text)) return false;
      return GUARDS[feature].some((pattern) => pattern.test(text));
    });
  });
}

const RELATIVE_OR_ABSOLUTE = "px|rem|em|r?ch|r?ex|r?cap|r?ic|r?lh|cm|mm|in|pt|pc|q";
const LENGTH = new RegExp(`(?:\\d*\\.)?\\d+(?:${RELATIVE_OR_ABSOLUTE})\\b`, "g");

/** A length, or a calculation of lengths, that depends on neither the room nor the content. */
function isFixedLength(value: string): boolean {
  const lengths = value.match(LENGTH) ?? [];
  if (lengths.every(isZero)) return false;
  const rest = value.replace(LENGTH, "").replace(/\b(calc|min|max|clamp)\(/g, "");
  return !/[a-z%]/.test(rest);
}

const NOT_A_PROPERTY =
  /^(ease(-in)?(-out)?|linear|step-start|step-end|steps|cubic-bezier|normal|allow-discrete|var|calc)$/;

/** The words of a transition item that name a property; undefined when a var() may hold the name. */
function transitionNames(item: string): string[] | undefined {
  const variables = [...item.matchAll(/var\(\s*(--[\w-]+)/g)].map((match) => match[1] ?? "");
  const names = words(item).filter(
    (word) => !/^(\d*\.)?\d+m?s$/.test(word) && !NOT_A_PROPERTY.test(word),
  );
  if (
    names.length === 0 &&
    variables.some((name) => !/duration|delay|time|speed|eas(e|ing)/.test(name))
  )
    return undefined;
  return names;
}

/** `transition: 200ms ease` names no property, which means all of them. */
function animatesAll(property: string, value: string): boolean {
  return splitTop(value, /,/).some((item) => {
    const names = transitionNames(item);
    if (names?.includes("all")) return true;
    const moves =
      /duration|time|speed/.test(item) || item.match(DURATIONS)?.some((d) => !isZero(d));
    return property === "transition" && names?.length === 0 && moves === true;
  });
}

function removesOutline(property: string, value: string): boolean {
  if (!/^outline(-style|-width)?$/.test(property)) return false;
  return words(value).some((word) => word === "none" || /^[+-]?0*\.?0+[a-z]*$/.test(word));
}

/** The compound selectors of each selector of a list; `&` stands for the parent and counts as deep. */
function depthOf(selector: string, parent: number): number {
  // A blanked string in an attribute holds spaces and is no combinator.
  const parts = words(selector.replace(/\[[^\]]*\]/g, "[]").replace(/[>+~]/g, " "));
  const nested = selector.includes("&") ? 0 : parent;
  return parts.reduce((sum, part) => sum + (part.includes("&") ? Math.max(1, parent) : 1), nested);
}

/** `:root`, `html.dark`, `.light[data-accent="x"]`: one compound that stands for a whole theme. */
const THEME_SELECTOR =
  /^(:root|:host|html|body|\.dark|\.light|\.theme-[\w-]+|\[data-(theme|mode|color-scheme|color-mode)\b[^\]]*\])([.:([][^\s>+]*)?$/;
const isTheme = (selector: string): boolean =>
  THEME_SELECTOR.test(selector.replace(/\[[^\]]*\]/g, (part) => part.replace(/\s+/g, "")));

/** True for a custom property that a global stylesheet declares for a theme: a token, wherever the file is. */
function definesToken(file: CssFile, d: Declaration): boolean {
  if (file.isModule || !d.property.startsWith("--")) return false;
  const owner = d.context.findLast((block) => block.kind === "rule" || block.atName === "theme");
  if (owner === undefined) return false;
  if (owner.kind === "at") return true;
  if (owner.context.some((block) => block.kind === "rule")) return false;
  return splitTop(owner.prelude.toLowerCase(), /,/).every(isTheme);
}

/** True when a rule for every element ends all motion under prefers-reduced-motion: reduce. */
function stopsAllMotion(sheet: Sheet): boolean {
  const stops = (name: string): boolean =>
    sheet.declarations.some(
      (d) =>
        (d.property === name || d.property === `${name}-duration`) &&
        inside(d.context, "media", /prefers-reduced-motion\s*(:\s*reduce\s*)?\)/i) &&
        splitTop(d.context.findLast((block) => block.kind === "rule")?.prelude ?? "", /,/).some(
          (selector) => selector.trim() === "*",
        ),
    );
  return stops("animation") && stops("transition");
}

const FOCUS = /:focus(?![-\w])/;
/** A text field matches :focus-visible after a click too; the reset for a mouse click names :focus-visible itself. */
const FOCUS_IS_VISIBLE =
  /:not\(\s*:focus-visible\s*\)|(?:^|[\s>+~])textarea[^\s>+~]*:focus|:-webkit-autofill/;

function checkSheet(
  file: CssFile,
  p: Parameters,
  known: Set<string>,
  tokenValues: TokenValues,
  isTokenContext: (file: CssFile, context: readonly Block[]) => boolean,
  motionStops: boolean,
  add: Add,
): void {
  const { sheet, shown, source } = file;
  /** A selector as written, on one line. */
  const written = ({ offset, prelude }: Block): string =>
    source.slice(offset, offset + prelude.length).replace(/\s+/g, " ");
  if (sheet.unbalanced) add("unbalanced", shown, { line: 1, column: 1 });

  // The declarations of each block, and the rules that style something where hover may not exist.
  const byBlock = new Map<Block | undefined, Declaration[]>();
  const withoutHoverQuery = new Set<Block>();
  for (const declaration of sheet.declarations) {
    const owner = declaration.context.at(-1);
    const list = byBlock.get(owner);
    if (list === undefined) byBlock.set(owner, [declaration]);
    else list.push(declaration);
    if (!guarded(declaration.context, "hover"))
      for (const block of declaration.context) withoutHoverQuery.add(block);
  }

  // Selectors.
  const viewportQueries = new Set<string>();
  const depths = new Map<Block, number>();
  for (const block of sheet.blocks) {
    const prelude = block.prelude.toLowerCase();
    if (block.kind === "at") {
      if (block.atName === "media" && /\b(min-|max-)?width\b/.test(prelude)) {
        viewportQueries.add(prelude.replace(/\s+/g, " "));
        if (file.isModule) add("viewport-query-in-module", shown, block, written(block));
      }
      continue;
    }
    if (block.context.at(-1)?.atName.endsWith("keyframes") || /^:(export|import)\b/.test(prelude))
      continue;
    if (splitTop(prelude, /,/).some((s) => FOCUS.test(s) && !FOCUS_IS_VISIBLE.test(s)))
      add("focus-not-visible", shown, block, written(block));
    if (/:hover\b/.test(prelude) && withoutHoverQuery.has(block))
      add("hover-without-media", shown, block, written(block));
    // An id inside :where() weighs nothing.
    if (/#[a-z_-]/.test(prelude.replace(/:where\((?:[^()]|\([^()]*\))*\)/g, "")))
      add("id-selector", shown, block, written(block));
    if (/(?<!user-):(in)?valid\b/.test(prelude))
      add("invalid-before-input", shown, block, written(block));
    if (hasNestedHas(prelude)) add("nested-has", shown, block, written(block));
    const parent = block.context.findLast((outer) => outer.kind === "rule");
    const parentDepth = parent === undefined ? 0 : (depths.get(parent) ?? 0);
    const selectors = splitTop(prelude, /,/);
    const depth = Math.max(0, ...selectors.map((selector) => depthOf(selector, parentDepth)));
    depths.set(block, depth);
    if (depth > p.maxDepth && parentDepth <= p.maxDepth)
      add("deep-selector", shown, block, written(block));
  }
  if (viewportQueries.size >= p.ladderSize) {
    const first = sheet.blocks.find(
      (block) => block.atName === "media" && /width/i.test(block.prelude),
    );
    if (first !== undefined)
      add("breakpoint-ladder", shown, first, `${viewportQueries.size} width queries`);
  }

  // Declarations.
  for (const d of sheet.declarations) {
    if (d.context.some((block) => DESCRIPTOR_BLOCKS.has(block.atName))) continue;
    const innermost = d.context.at(-1);
    if (file.isModule && /^:(export|import)\b/.test(innermost?.prelude ?? "")) continue;
    const token = isTokenContext(file, d.context) || definesToken(file, d);
    const value = d.value.toLowerCase();
    const name = plainName(d.property);
    const isCustom = d.property.startsWith("--");
    const siblings = byBlock.get(innermost) ?? [];
    const rule = d.context.findLast((block) => block.kind === "rule")?.prelude.toLowerCase() ?? "";

    if (
      !isCustom &&
      name === d.property &&
      !d.property.startsWith("-") &&
      !known.has(d.property) &&
      !(file.isModule && d.property === "composes")
    )
      add("unknown-property", shown, d, d.property);
    // The override of motion has to beat styles that a library writes inline.
    if (d.important && !token && !inside(d.context, "media", /prefers-reduced-motion/i))
      add("important", shown, d, `${d.property}: ${d.value}`);
    // Outside :focus-visible there is no keyboard ring to remove.
    if (
      removesOutline(d.property, value) &&
      !splitTop(rule, /,/).every((selector) => selector.includes(":not(:focus-visible)"))
    )
      add("outline-none", shown, d);
    if (name === "transition" || name === "transition-property") {
      if (animatesAll(name, value)) add("transition-all", shown, d);
      for (const word of splitTop(value, /,/).flatMap(words))
        if (p.layoutProperties.includes(word)) add("transition-layout", shown, d, word);
    }
    const replacement = p.physicalInline[d.property];
    if (replacement !== undefined)
      add("physical-inline", shown, d, `${d.property} -> ${replacement}`);
    if (p.physicalValues[d.property]?.includes(value))
      add("physical-inline", shown, d, `${d.property}: ${value}`);
    const isFontSize =
      d.property === "font-size" ||
      d.property === "font" ||
      /^--(font-size|text|step|type|fs)\b(?!-(shadow|indent|decoration|underline))/.test(
        d.property,
      );
    // What follows the slash of `font` is the line height.
    const size = d.property === "font" ? (splitTop(value, /\//)[0] ?? "") : value;
    if (isFontSize && size.match(/(?<![\w-])(\d*\.)?\d+px\b/g)?.some((px) => !isZero(px)))
      add("px-font-size", shown, d, `${d.property}: ${d.value}`);
    if (
      (d.property === "height" || d.property === "block-size") &&
      !token &&
      isFixedLength(value)
    ) {
      const sizedBothWays = siblings.some(
        (s) =>
          (s.property === "width" || s.property === "inline-size") &&
          isFixedLength(s.value.toLowerCase()),
      );
      // A line, or a drawn pseudo-element, holds no text.
      const line = /^([\d.]+)(px|rem|em)$/.exec(value);
      const thin = line !== null && Number(line[1]) * (line[2] === "px" ? 1 : 16) <= 8;
      const drawn =
        /::-(webkit|moz|ms)-/.test(rule) ||
        siblings.some((s) => s.property === "content" && /^(""|'')$/.test(s.rawValue));
      if (!sizedBothWays && !thin && !drawn)
        add("fixed-height", shown, d, `${d.property}: ${d.value}`);
    }
    if (
      reachesFullHeight(value) &&
      !siblings
        .slice(siblings.indexOf(d) + 1)
        .some((s) => s.property === d.property && /\d[sd]vh\b/i.test(s.value))
    )
      add("vh-unit", shown, d, d.value);
    if (d.property === "z-index" || (!token && /^--(.*-)?z(-|$)/.test(d.property))) {
      const large = value
        .match(/(?<![\w.-])\+?\d+(?![\w.%])/g)
        ?.find((number) => Number(number) > p.maxZIndex);
      if (large !== undefined) add("z-index-war", shown, d, `${d.property}: ${d.value}`);
    }
    if (!token && (p.colourProperties.includes(d.property) || isCustom) && hasRawColour(value, p))
      add("raw-colour", shown, d, d.value);
    if (!token && namesFont(file, d, rule))
      add("literal-font-family", shown, d, d.rawValue.replace(/\s+/g, " "));
    const family = token ? undefined : propertyFamily(name);
    if (family !== undefined) {
      const values = tokenValues.get(family);
      for (const word of value.split(/[\s,()/]+/)) {
        const equal = values?.get(plainValue(word));
        if (equal !== undefined) add("raw-value-has-token", shown, d, `${word} is ${equal}`);
      }
    }
    if (
      family === "duration" &&
      !motionStops &&
      !inside(d.context, "media", /prefers-reduced-motion/i)
    ) {
      const literal = value.match(DURATIONS)?.find((duration) => !isZero(duration));
      if (literal !== undefined) add("literal-duration", shown, d, literal);
    }
    if (
      d.property === "animation-timeline" &&
      !/^(auto|none)$/.test(value) &&
      !WIDE_KEYWORD.test(value) &&
      !guarded(d.context, "motion")
    )
      add("scroll-timeline-without-query", shown, d, d.value);
  }
}

/** True for vh values near the whole window: a smaller share ends above the browser toolbar, as does a min() with a length. */
function reachesFullHeight(value: string): boolean {
  if (value.startsWith("min(") && splitTop(value.slice(4, -1), /,/).some((a) => isFixedLength(a)))
    return false;
  return [...value.matchAll(/(?<![\w.-])[+-]?((?:\d*\.)?\d+)vh\b/g)].some(
    ([, number]) => Number(number) >= 90,
  );
}

const GENERIC_FAMILY =
  /^((ui-)?(serif|sans-serif|monospace)|ui-rounded|system-ui|cursive|fantasy|math|emoji|fangsong|generic\([^)]*\))$/;
const ICON_FONT = /ico(n|moon)|awesome|glyph|material symbols/i;
/** The words of the `font` shorthand before the size, and the size keywords. */
const BEFORE_SIZE =
  /^(italic|oblique|normal|small-caps|bold(er)?|lighter|[1-9]\d{0,3}|((extra|ultra|semi)-)?(condensed|expanded)|[\d.-]+(deg|turn|g?rad))$/;

/** The families of a font-family or font value; a system font (`font: menu`) and a hidden text (`font: 0/0 a`) have none. */
function fontFamilies(property: string, value: string): string[] {
  const list = splitTop(value, /,/).map((item) => item.trim());
  if (property === "font") {
    const parts = splitTop((list[0] ?? "").replace(/\s*\/\s*/g, "/"), /\s/).filter(Boolean);
    const size = parts.findIndex((word) => !BEFORE_SIZE.test(word));
    if (/^0[a-z]*(\/|$)/.test(parts[size] ?? "")) return [];
    // A size after a var() that holds the weight is no part of the family.
    list[0] = parts
      .slice(size + 1)
      .filter((word) => !/^[\d.]/.test(word))
      .join(" ");
  }
  return list.filter((family) => family !== "");
}

/** True for a font family that is written out where a token should be read. */
function namesFont(file: CssFile, d: Declaration, rule: string): boolean {
  if (d.property !== "font-family" && d.property !== "font") return false;
  const all = fontFamilies(d.property, d.value.toLowerCase());
  const written = all.filter((family) => !family.startsWith("var("));
  if (written.length === 0 || written.some((family) => WIDE_KEYWORD.test(family))) return false;
  if (written.some((family) => !GENERIC_FAMILY.test(family))) return !ICON_FONT.test(d.rawValue);
  // A generic family after a token is its fallback.
  if (written.length < all.length) return false;
  return !(
    /reset|base|normalize|preflight/i.test(basename(file.shown)) ||
    inside(d.context, "layer", /reset|base|normalize|preflight/i) ||
    !/[.#[&]/.test(rule)
  );
}

/** The text between the parenthesis at `open` and its partner. */
function group(text: string, open: number): string {
  let depth = 0;
  for (let end = open; end < text.length; end += 1) {
    if (text[end] === "(") depth += 1;
    if (text[end] === ")") depth -= 1;
    if (depth === 0) return text.slice(open + 1, end);
  }
  return text.slice(open + 1);
}

function hasNestedHas(prelude: string): boolean {
  return [...prelude.matchAll(/:has\(/g)].some((match) =>
    group(prelude, match.index + 4).includes(":has("),
  );
}

function hasRawColour(value: string, p: Parameters): boolean {
  if (HEX.test(value) || COLOUR_FUNCTION.test(value)) return true;
  // Black and white inside a color-mix() of a token only shade the token.
  let text = value;
  for (const match of value.matchAll(/color-mix\(/g)) {
    const mix = group(value, match.index + 9);
    if (mix.includes("var("))
      text = text.replace(mix, mix.replace(/(?<![\w-])(black|white)\b/g, ""));
  }
  return text
    .split(/[^a-z-]+/)
    .some(
      (word) =>
        p.namedColours.includes(word) &&
        !p.allowedColourWords.includes(word) &&
        !p.systemColours.includes(word),
    );
}

const FULL_WIDTH = /^(calc\(\s*)?100[dsl]?v[wi]\s*\)?$/;
const FULL_OR_WIDER = /^(calc\(\s*)?[1-9]\d{2,}(\.\d+)?[dsl]?v[wi]\s*\)?$/;
/** True for the width of the viewport, or a max() that is never below it. */
function isFullWidth(value: string, width = FULL_WIDTH): boolean {
  if (width.test(value)) return true;
  if (!/^max\(.*\)$/s.test(value) || group(value, 3).length !== value.length - 5) return false;
  return splitTop(group(value, 3), /,/).some((part) => width.test(part.trim()));
}
/** False for a largest width that leaves 100vw as it is. */
const isCap = (value: string): boolean =>
  !/^(none|initial|unset|revert)$/.test(value) && !isFullWidth(value, FULL_OR_WIDER);

/**
 * Boxes that widen no page: what the browser lays out against the viewport,
 * read from the element or from a name such as `.share-dialog`, and the
 * drawing of a pseudo-element, which its owner cuts off.
 */
const NO_PAGE_WIDTH =
  /::?(backdrop|before|after)\b|(^|[\s>+~])dialog(?![\w-])|:modal\b|\[popover|:popover-open|[.#][\w-]*(dialog|modal|popover|backdrop|overlay)(?![\w-])/;

/** Each selector a declaration styles, with the rules around it, as one text. */
function selectorsOf(d: Declaration): string[] {
  const rules = d.context
    .filter((block) => block.kind === "rule")
    .map((block) => block.prelude.toLowerCase().replace(/\s+/g, " "));
  const last = splitTop(rules.pop() ?? "", /,/);
  return last.map((selector) => [...rules, selector.trim()].join(" { "));
}

/** The queries around a declaration, or "". A layer and @supports are none: they are taken to hold. */
const queryOf = (d: Declaration): string =>
  d.context
    .filter((block) => block.kind === "at" && !/^(layer|supports)$/.test(block.atName))
    .map((block) => block.prelude.toLowerCase().replace(/\s+/g, " "))
    .join(" ");

interface PageBox {
  readonly root: "html" | "body";
  /** The media and container queries around the declaration, or "". */
  readonly query: string;
  readonly file: CssFile;
  readonly d: Declaration;
}

/** The declarations of html and body themselves, not of a state of them such as `html:has(...)`. */
function pageBoxes(files: readonly CssFile[]): PageBox[] {
  return files.flatMap((file) =>
    file.sheet.declarations.flatMap((d) => {
      const query = queryOf(d);
      const names = selectorsOf(d).flatMap((selector) =>
        selector
          .replace(/^:(?:where|is)\(([^()]*)\)$/, "$1")
          .split(",")
          .map((name) => name.trim()),
      );
      const roots = new Set(
        names.flatMap((name) =>
          name === "body"
            ? ["body" as const]
            : name === "html" || name === ":root"
              ? ["html" as const]
              : [],
        ),
      );
      return [...roots].map((root) => ({ root, query, file, d }));
    }),
  );
}

/** The two overflow values the last declarations of a box give it, and the one that sets the first. */
function overflowOf(boxes: readonly PageBox[]): { x: string; y: string; from?: PageBox } {
  const result: { x: string; y: string; from?: PageBox } = { x: "visible", y: "visible" };
  for (const box of boxes) {
    // A var() is not known here, and a wide keyword sets nothing: both count as no overflow.
    const [first = "visible", second = first] = words(box.d.value.toLowerCase()).map((word) =>
      /^(hidden|clip|auto|scroll)$/.test(word) ? word : "visible",
    );
    if (/^overflow(-x|-inline)?$/.test(box.d.property)) {
      result.x = first;
      result.from = box;
    }
    if (/^overflow(-y|-block)?$/.test(box.d.property)) result.y = second;
  }
  return result;
}

/** The rules about the width of the page and what scrolls it: they need html and body of every file. */
function checkPage(files: readonly CssFile[], add: Add): void {
  const boxes = pageBoxes(files);
  const of = (root: PageBox["root"], query: string): PageBox[] =>
    boxes.filter((box) => box.root === root && (box.query === "" || box.query === query));

  const reported = new Set<Declaration>();
  for (const query of new Set(["", ...boxes.map((box) => box.query)])) {
    const page = overflowOf(of("html", query));
    const body = overflowOf(of("body", query));
    const { from } = body;
    // The value of body goes to the viewport only while html has none.
    const ownOverflow = page.x !== "visible" || page.y !== "visible";
    const scrollsItself = of("body", query).some(
      ({ d }) =>
        /^(max-)?(height|block-size)$/.test(d.property) && !/^(auto|none)$/.test(d.value.trim()),
    );
    if (body.x !== "hidden" || !ownOverflow || /^(hidden|clip)$/.test(page.y) || scrollsItself)
      continue;
    if (from === undefined || reported.has(from.d)) continue;
    reported.add(from.d);
    add("body-scroll-container", from.file.shown, from.d, `${from.d.property}: ${from.d.value}`);
  }

  const cut = (root: PageBox["root"]): boolean =>
    /^(hidden|clip)$/.test(overflowOf(of(root, "")).x);
  if (cut("html") || cut("body")) return;
  for (const { shown, sheet } of files) {
    // The selectors with one of these anywhere, and those that have it outside all queries.
    const fixed = { some: new Set<string>(), always: new Set<string>() };
    const capped = { some: new Set<string>(), always: new Set<string>() };
    for (const d of sheet.declarations) {
      const value = d.value.toLowerCase();
      const isFixed = d.property === "position" && value === "fixed";
      if (!isFixed && !(/^max-(width|inline-size)$/.test(d.property) && isCap(value))) continue;
      const { some, always } = isFixed ? fixed : capped;
      for (const selector of selectorsOf(d)) {
        some.add(selector);
        if (queryOf(d) === "") always.add(selector);
      }
    }
    sheet.declarations.forEach((d, index) => {
      const match = /^(min-)?(width|inline-size)$/.exec(d.property);
      if (match === null || !isFullWidth(d.value.toLowerCase())) return;
      if (d.context.some((block) => block.atName.endsWith("keyframes"))) return;
      const owner = d.context.at(-1);
      const later = sheet.declarations
        .slice(index + 1)
        .some((other) => other.property === d.property && other.context.at(-1) === owner);
      const reach = queryOf(d) === "" ? "always" : "some";
      const harmless = selectorsOf(d).every(
        (selector) =>
          fixed[reach].has(selector) ||
          NO_PAGE_WIDTH.test(selector) ||
          (match[1] === undefined && capped[reach].has(selector)),
      );
      if (!later && !harmless) add("full-viewport-width", shown, d, `${d.property}: ${d.value}`);
    });
  }
}

/** The names of an order statement (`@layer a, b;`) without spaces. */
const orderOf = (text: string): string => text.replace(/^@layer/i, "").replace(/\s+/g, "");

function checkProject(files: readonly CssFile[], p: Parameters, add: Add): void {
  const all = files.flatMap((file) => file.sheet.declarations.map((d) => ({ file, d })));
  const blocks = files.flatMap((file) => file.sheet.blocks.map((block) => ({ file, block })));

  const animates = all.find(({ d }) => {
    const value = d.value.toLowerCase();
    const name = plainName(d.property);
    if (value === "none" || WIDE_KEYWORD.test(value)) return false;
    const times = value.match(DURATIONS) ?? [];
    const still = times.length > 0 && times.every(isZero) && !value.includes("var(");
    if (/^(transition|animation)(-duration)?$/.test(name)) return !still;
    return name === "animation-name";
  });
  const reduced = blocks.some(
    ({ block }) => block.atName === "media" && /prefers-reduced-motion/i.test(block.prelude),
  );
  if (animates !== undefined && !reduced)
    add("reduced-motion-missing", animates.file.shown, animates.d);

  const lightDark = all.find(({ d }) => /light-dark\(/i.test(d.value));
  const scheme = all.some(({ d }) => d.property === "color-scheme");
  if (lightDark !== undefined && !scheme)
    add("light-dark-without-scheme", lightDark.file.shown, lightDark.d);

  // A property registered with the syntax "*" stays a list of tokens and freezes nothing.
  const registered = new Set(
    all
      .filter(({ d }) => d.property === "syntax" && !/^["']\s*\*\s*["']$/.test(d.rawValue))
      .map(({ d }) => /^@property\s+(--\S+)/i.exec(d.context.at(-1)?.prelude ?? "")?.[1]),
  );
  for (const { file, d } of all) {
    if (registered.has(d.property) && (/light-dark\(/i.test(d.value) || CQ_UNIT.test(d.value)))
      add("registered-freezes", file.shown, d, d.property);
  }

  checkLayers(files, p, add);
}

function checkLayers(files: readonly CssFile[], p: Parameters, add: Add): void {
  const statements = files.flatMap((file) =>
    file.sheet.statements.filter((s) => s.atName === "layer").map((s) => ({ file, s })),
  );
  // The global stylesheets own the order; a module repeats it. Without one, the modules are all there is.
  const global = statements.filter(({ file }) => !file.isModule);
  const owners = global.length > 0 ? global : statements;
  const declared = new Set(
    owners.flatMap(({ s }) =>
      orderOf(s.text)
        .split(",")
        .map((name) => name.split(".")[0] ?? ""),
    ),
  );
  // The entry of Tailwind brings its own order statement for these names.
  const framework = files.some((file) =>
    file.sheet.statements.some(
      (s) =>
        s.atName === "tailwind" ||
        (s.atName === "import" &&
          /["'(]tailwindcss(\/index(\.css)?)?["')]/.test(
            file.source.slice(s.offset, s.offset + 60),
          )),
    ),
  );
  if (framework)
    for (const name of ["theme", "base", "components", "utilities"]) declared.add(name);
  const orders = new Set(owners.map(({ s }) => orderOf(s.text)).filter((o) => o.includes(",")));

  const used = files.flatMap((file) => [
    ...file.sheet.blocks
      .filter((block) => block.atName === "layer" && !inside(block.context, "layer"))
      .map((at) => ({ file, at, name: orderOf(at.prelude) })),
    ...file.sheet.statements
      .filter((s) => s.atName === "import")
      .map((at) => ({
        file,
        at,
        name: /(?<![\w-])layer\(\s*([\w.-]+)\s*\)/i.exec(at.text)?.[1] ?? "",
      }))
      .filter(({ name }) => name !== ""),
  ]);
  if (declared.size === 0 && used[0] !== undefined)
    add("layer-order-missing", used[0].file.shown, used[0].at);
  else
    for (const { file, at, name } of used) {
      const layer = name.split(".")[0] ?? "";
      if (layer !== "" && !declared.has(layer)) add("undeclared-layer", file.shown, at, layer);
    }

  for (const { isModule, shown, sheet } of files) {
    if (!isModule) continue;
    const first = sheet.statements.find((s) => s.atName !== "charset");
    const firstBlock = sheet.blocks[0];
    const order = first?.atName === "layer" ? orderOf(first.text) : "";
    // A module without a layer cannot fix another order.
    const layered =
      order !== "" || used.some(({ file, name }) => file.shown === shown && name !== "");
    if (!layered) {
      // module-outside-layer below says what to do.
    } else if (
      !order.includes(",") ||
      (first?.offset ?? 0) > (firstBlock?.offset ?? Infinity) ||
      (orders.size > 0 && !orders.has(order))
    )
      add("module-order-missing", shown, first ?? firstBlock ?? { line: 1, column: 1 });
    const outside = sheet.blocks.find((block) => {
      if (block.kind !== "rule" || /^:(export|import)\b/.test(block.prelude)) return false;
      if (block.context.some((outer) => outer.atName.endsWith("keyframes"))) return false;
      const layer = block.context.find((outer) => outer.atName === "layer");
      if (layer === undefined) return true;
      const name = orderOf(layer.prelude).split(".")[0] ?? "";
      // A misspelt layer is the finding undeclared-layer.
      return name !== p.componentLayer && declared.has(p.componentLayer) && declared.has(name);
    });
    if (outside !== undefined) add("module-outside-layer", shown, outside, outside.prelude);
  }
}

const IMPORT = /\b(?:from|import|import\s*\(|require\s*\()\s*(["'`])/g;
const ASSIGN = String.raw`\s*(?:[-+*/%&|^]|\*\*|<<|>>>?|&&|\|\||\?\?)?=(?![=>])`;

const NO_STYLESHEET =
  /^(react-native|expo|@react-email|@react-pdf)([-/]|$)|^@expo\/|^(react-email|satori|next\/og|@vercel\/og)$/;

const endOf = (match: RegExpMatchArray): number => (match.index ?? 0) + match[0].length;

/** The literal text of the string at an offset of the source, or undefined for another expression. */
function literalAt(text: string, offset: number): string | undefined {
  return /^\s*(["'`])(.*?)\1/.exec(text.slice(offset, offset + 300))?.[2];
}

function checkCode(text: string, read: Code, shown: string, p: Parameters, add: Add): void {
  const { code } = read;
  const locate = locator(text);
  const report = (rule: string, offset: number, detail: string): void =>
    add(rule, shown, locate(offset), detail);

  const isRuntime = (name: string): boolean =>
    p.cssInJsPackages.some((pkg) => name === pkg || name.startsWith(`${pkg}/`));
  for (const match of code.matchAll(IMPORT)) {
    const name = literalAt(text, match.index + match[0].length - 1) ?? "";
    // `import type` leaves no import behind.
    const before = code.slice(Math.max(0, match.index - 500), match.index);
    const statement = before.slice(
      Math.max(before.lastIndexOf("import"), before.lastIndexOf("export")),
    );
    const typeOnly = match[0].startsWith("from") && /^\w+\s+type\s+\S/.test(statement);
    if (isRuntime(name) && !typeOnly) report("css-in-js", match.index, name);
  }
  for (const comment of read.comments) {
    const name = /@jsxImportSource\s+(\S+)/.exec(comment.text)?.[1] ?? "";
    if (isRuntime(name)) add("css-in-js", shown, comment, name);
  }
  if (p.cssInJsPackages.includes("styled-jsx"))
    for (const match of code.matchAll(/<style\s+(?:global\s+)?jsx\b/g))
      report("css-in-js", match.index, "styled-jsx");

  // No stylesheet reaches a native view, an e-mail or a drawn image.
  const noStylesheet = [...code.matchAll(IMPORT)].some((match) =>
    NO_STYLESHEET.test(literalAt(text, endOf(match) - 1) ?? ""),
  );
  for (const offset of noStylesheet ? [] : read.styles) {
    const keys = styleKeys(text, code, offset + 1).filter((key) => !key.startsWith("--"));
    if (keys.length > 0) report("inline-style", code.lastIndexOf("style", offset), keys.join(", "));
  }

  const written = (
    pattern: string,
    name: (match: RegExpMatchArray) => string | undefined,
  ): void => {
    for (const match of code.matchAll(new RegExp(pattern, "g"))) {
      const property = name(match);
      if (property !== undefined && !property.startsWith("--"))
        report("style-assignment", match.index, property);
    }
  };
  written(String.raw`\.style\s*[!?]?\.\s*([a-zA-Z]+)${ASSIGN}`, (match) => match[1]);
  written(String.raw`\.style\s*(?:\?\.)?\[([^\]]*)\]${ASSIGN}`, (match) => {
    const start = (match.index ?? 0) + match[0].indexOf("[") + 1;
    return literalAt(text, start) ?? `[${match[1]?.trim() ?? ""}]`;
  });
  // `x.style = "dark"` may be any object; a declaration has a colon.
  written(String.raw`\.style${ASSIGN}`, (match) => {
    const css = literalAt(text, endOf(match));
    return css?.includes(":") ? css.split(":")[0]?.trim() : undefined;
  });
  written(String.raw`\bObject\s*\.\s*assign\(\s*[^,;{}]*\.style\s*,`, () => "Object.assign");
  written(String.raw`\.\s*setAttribute\(`, (match) => {
    if (literalAt(text, endOf(match)) !== "style") return undefined;
    return literalAt(text, code.indexOf(",", endOf(match)) + 1) ?? "style attribute";
  });
  written(String.raw`\.style\s*[!?]?\.\s*setProperty\(`, (match) => literalAt(text, endOf(match)));
}

/**
 * The keys of the object literals a `style={...}` attribute can give the
 * element, from the offset after its brace: in a condition, behind a cast,
 * in the result of an arrow function and in a spread, not in the arguments
 * of a call. A computed key that is no string is left out.
 */
function styleKeys(text: string, code: string, start: number): string[] {
  const keys: string[] = [];
  const close = (open: number): number => {
    let depth = 0;
    for (let at = open; at < code.length; at += 1) {
      if (/[([{]/.test(code[at] ?? "")) depth += 1;
      if (/[)\]}]/.test(code[at] ?? "")) depth -= 1;
      if (depth === 0) return at;
    }
    return code.length;
  };
  const readObject = (from: number, end: number): void => {
    let key = from;
    for (let at = from; at <= end; at += 1) {
      if (at < end && /[([{]/.test(code[at] ?? "")) at = close(at);
      else if (at === end || code[at] === ",") {
        const lead = code.slice(key, at).search(/\S/);
        const begin = key + lead;
        if (lead !== -1 && code.startsWith("...", begin)) readValue(begin + 3, at);
        else if (lead !== -1) {
          const computed = code[begin] === "[";
          const name = computed
            ? literalAt(text, begin + 1)
            : (literalAt(text, begin) ?? /^[\w$]+/.exec(code.slice(begin, at))?.[0]);
          if (name !== undefined) keys.push(name);
        }
        key = at + 1;
      }
    }
  };
  const readValue = (from: number, end: number): void => {
    for (let at = from; at < end; at += 1) {
      const char = code[at] ?? "";
      if (!/[([{]/.test(char)) continue;
      const last = close(at);
      const before = code.slice(from, at).trimEnd();
      const parameters = /^\)\s*(:[^=]*)?=>/.test(code.slice(last, last + 80));
      const value = /(?:^|[?:&|(]|=>|\breturn)$/.test(before);
      if (char === "{" && value && !before.endsWith("=>")) readObject(at + 1, last);
      else if (value && !parameters && char !== "[") readValue(at + 1, last);
      at = last;
    }
  };
  readValue(start, close(start - 1));
  return keys;
}

try {
  process.exit(main(process.argv.slice(2)));
} catch (error) {
  if (error instanceof InputError) {
    console.error(`input error: ${error.message}\n\n${USAGE}`);
    process.exit(2);
  }
  throw error;
}
