#!/usr/bin/env bun
/**
 * Checks the stylesheets of a project, and the styles in its scripts,
 * against the rules of the topic `css`: layers declared and used by name,
 * colours and durations from tokens, focus kept visible, motion that
 * respects reduced motion, logical properties, no breakpoint ladder, no
 * !important, no fixed heights, no unknown properties, no CSS-in-JS
 * runtime and no styles written by scripts.
 *
 *   bun css-audit.ts [paths...] [--fail-on error|warning|none]
 *                    [--rules <file>] [--json]
 *
 * paths      files or folders. Default: src/ of the current folder. Folders
 *            named node_modules, dist, build, coverage, out and folders that
 *            start with a dot are skipped. CSS: .css. Code: .ts .tsx .js
 *            .jsx, except declaration files and tests (*.test.*, *.spec.*):
 *            a test may set styles to build the case it checks.
 * --fail-on  the lowest severity that makes the exit code 1. Default: error.
 * --rules    the rule file. Default: assets/css/audit-rules.json of this
 *            skill. Unknown properties are read from
 *            assets/css/known-properties.json next to it.
 * --json     print one JSON object instead of lines.
 *
 * Token file: a file whose name contains "tokens", or any rule inside
 * `@layer tokens`. Literal colours and durations are allowed there only.
 *
 * Project rules (reduced motion, color-scheme, layer order, registered
 * properties) look at all scanned files together: scan the whole style
 * folder, not one file, or they report what another file provides.
 *
 * A finding is accepted on purpose with a comment on its line or on the
 * line above: `css-audit-ignore <rule-id>: <reason>`. A marker without a
 * reason is itself an error (rule `ignore-without-reason`) and silences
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
 * The audit reads the text; it does not render. It cannot see a rule that
 * a later layer or a more specific selector overrides. Read each finding.
 *
 * Exit codes:
 *   0  no finding at or above the --fail-on severity
 *   1  at least one finding at or above it (each is listed)
 *   2  input error: a missing path, no file to check, an unreadable or
 *      invalid rule file, a bad argument
 *
 * Needs only Bun. It reads files and changes nothing.
 */

import { readFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";

import {
  collectFiles,
  inside,
  parse,
  type Block,
  type Declaration,
  type Sheet,
} from "./css-source.ts";

const USAGE = `Usage: bun css-audit.ts [paths...] [--fail-on error|warning|none] [--rules <file>] [--json]

Checks stylesheets and the styles in scripts against the rules of the topic
css: layers, tokens, focus, reduced motion, logical properties, breakpoint
ladders, !important, fixed heights, unknown properties, CSS-in-JS.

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
  readonly path: string;
  readonly shown: string;
  readonly text: string;
  readonly sheet: Sheet;
  readonly isModule: boolean;
  readonly isTokenFile: boolean;
}

class InputError extends Error {}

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
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] ?? "";
    if (arg === "--json") json = true;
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
  message: "An ignore marker without a reason",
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

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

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
  meta.set(IGNORE_WITHOUT_REASON.id, IGNORE_WITHOUT_REASON);
  meta.set(IGNORE_UNUSED.id, IGNORE_UNUSED);
  return { meta, parameters, known: new Set(properties) };
}

/** Depth-0 comma split, for selector lists and transition lists. */
function splitTop(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = "";
  for (const char of text) {
    if (char === "(") depth += 1;
    if (char === ")") depth = Math.max(0, depth - 1);
    if (char === "," && depth === 0) {
      parts.push(current.trim());
      current = "";
    } else current += char;
  }
  if (current.trim() !== "") parts.push(current.trim());
  return parts;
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

const DESCRIPTOR_BLOCKS = new Set([
  "font-face",
  "property",
  "page",
  "counter-style",
  "view-transition",
  "font-feature-values",
  "font-palette-values",
]);
const COLOUR_FUNCTION = /\b(rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(/i;
const HEX = /#[0-9a-f]{3,8}\b/i;
const CQ_UNIT = /\d(cqi|cqw|cqh|cqb|cqmin|cqmax)\b/;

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
      ?.find((m) => m.rule === rule && (m.line === position.line || m.line === position.line - 1));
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
  for (const path of files) {
    const shown = relative(cwd, path) || basename(path);
    const text = readFileSync(path, "utf8");
    readIgnores(text, shown, ignores, (line) =>
      add("ignore-without-reason", shown, { line, column: 1 }),
    );
    if (path.endsWith(".css")) {
      cssFiles.push({
        path,
        shown,
        text,
        sheet: parse(text),
        isModule: path.endsWith(".module.css"),
        isTokenFile: basename(path).includes(parameters.tokenFiles),
      });
    } else checkCode(text, shown, parameters, add);
  }

  const tokenValues: TokenValues = new Map();
  const isTokenContext = (file: CssFile, context: readonly Block[]): boolean =>
    file.isTokenFile ||
    inside(context, "layer", new RegExp(`^@layer\\s+${parameters.tokenLayer}\\b`));
  for (const file of cssFiles) {
    for (const declaration of file.sheet.declarations) {
      if (!declaration.property.startsWith("--") || !isTokenContext(file, declaration.context))
        continue;
      const family = tokenFamily(declaration.property);
      if (family === undefined) continue;
      const value = declaration.value.trim().toLowerCase();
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

  for (const file of cssFiles)
    checkSheet(file, parameters, known, tokenValues, isTokenContext, add);
  checkProject(cssFiles, add);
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
    console.log(JSON.stringify({ files: files.length, errors, warnings, findings }, null, 2));
  } else {
    for (const f of findings) {
      console.log(
        `${f.file}:${f.line}:${f.column} ${f.severity} ${f.rule} ${f.message}\n  fix: ${f.fix} [${f.reference}]`,
      );
    }
    console.log(`${files.length} file(s), ${errors} error(s), ${warnings} warning(s)`);
  }
  return failing.length > 0 ? 1 : 0;
}

function listInputs(paths: readonly string[]): string[] {
  try {
    return collectFiles(paths, [".css", ".ts", ".tsx", ".js", ".jsx"]).filter(
      (file) => !/\.d(\.[\w]+)?\.ts$/.test(file) && !/\.(test|spec)(-d)?\.[jt]sx?$/.test(file),
    );
  } catch (error) {
    throw new InputError(messageOf(error));
  }
}

interface Marker {
  readonly line: number;
  readonly rule: string;
  used: boolean;
}

function readIgnores(
  text: string,
  file: string,
  ignores: Map<string, Marker[]>,
  missingReason: (line: number) => void,
): void {
  const markers: Marker[] = [];
  text.split("\n").forEach((line, index) => {
    for (const match of line.matchAll(/css-audit-ignore\s+([\w-]+)(?:\s*:\s*(\S[^*]*))?/g)) {
      const rule = match[1] ?? "";
      if ((match[2] ?? "").trim() === "") missingReason(index + 1);
      else markers.push({ line: index + 1, rule, used: false });
    }
  });
  ignores.set(file, markers);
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

function checkSheet(
  file: CssFile,
  p: Parameters,
  known: Set<string>,
  tokenValues: TokenValues,
  isTokenContext: (file: CssFile, context: readonly Block[]) => boolean,
  add: Add,
): void {
  const { sheet, shown } = file;
  if (sheet.unbalanced) add("unbalanced", shown, { line: 1, column: 1 });
  if (file.isModule) {
    const first = sheet.statements[0];
    const firstBlock = sheet.blocks[0];
    const orderFirst =
      first !== undefined &&
      first.atName === "layer" &&
      first.text.includes(",") &&
      (firstBlock === undefined || first.line <= firstBlock.line);
    if (!orderFirst) add("module-order-missing", shown, firstBlock ?? { line: 1, column: 1 });
  }

  // Selectors.
  let reportedOutsideLayer = false;
  const viewportQueries = new Set<string>();
  for (const block of sheet.blocks) {
    if (block.kind === "at") {
      if (block.atName === "media" && /\b(min-|max-)?width\b|\bwidth\s*[<>=]/.test(block.prelude)) {
        viewportQueries.add(block.prelude.replace(/\s+/g, " "));
        if (file.isModule) add("viewport-query-in-module", shown, block, block.prelude);
      }
      continue;
    }
    const prelude = block.prelude;
    if (
      file.isModule &&
      !reportedOutsideLayer &&
      !block.context.some((outer) => outer.atName === "layer")
    ) {
      add("module-outside-layer", shown, block, prelude);
      reportedOutsideLayer = true;
    }
    if (/:focus(?![-\w])/.test(prelude)) add("focus-not-visible", shown, block, prelude);
    if (/:hover\b/.test(prelude) && !inside(block.context, "media", /hover\s*:\s*hover/))
      add("hover-without-media", shown, block, prelude);
    if (
      /#[a-zA-Z_-][\w-]*/.test(withoutParens(prelude)) ||
      /:(is|where|not|has)\([^)]*#[a-zA-Z_-]/.test(prelude)
    )
      add("id-selector", shown, block, prelude);
    if (/(?<!user-):(in)?valid\b/.test(prelude)) add("invalid-before-input", shown, block, prelude);
    if (hasNestedHas(prelude)) add("nested-has", shown, block, prelude);
    for (const selector of splitTop(prelude)) {
      const parts = withoutParens(selector)
        .replace(/\s*([>+~])\s*/g, " ")
        .trim()
        .split(/\s+/)
        .filter((part) => part !== "" && part !== "&");
      if (parts.length > p.maxDepth) add("deep-selector", shown, block, selector);
    }
  }
  if (viewportQueries.size >= p.ladderSize) {
    const first = sheet.blocks.find(
      (block) => block.atName === "media" && /width/.test(block.prelude),
    );
    if (first !== undefined)
      add("breakpoint-ladder", shown, first, `${viewportQueries.size} width queries`);
  }

  // Declarations.
  const byBlock = new Map<Block | undefined, Declaration[]>();
  for (const declaration of sheet.declarations) {
    const owner = declaration.context[declaration.context.length - 1];
    const list = byBlock.get(owner) ?? [];
    list.push(declaration);
    byBlock.set(owner, list);
  }
  for (const d of sheet.declarations) {
    const innermost = d.context[d.context.length - 1];
    if (
      innermost !== undefined &&
      innermost.kind === "at" &&
      DESCRIPTOR_BLOCKS.has(innermost.atName)
    )
      continue;
    const token = isTokenContext(file, d.context);
    const value = d.value.toLowerCase();
    const isCustom = d.property.startsWith("--");
    const reducedMotionBlock = inside(d.context, "media", /prefers-reduced-motion/);

    if (!isCustom && !d.property.startsWith("-") && !known.has(d.property))
      add("unknown-property", shown, d, d.property);
    if (d.important && !token) add("important", shown, d, `${d.property}: ${d.value}`);
    if ((d.property === "outline" || d.property === "outline-style") && /^(none|0)$/.test(value))
      add("outline-none", shown, d);
    if (
      (d.property === "transition" || d.property === "transition-property") &&
      splitTop(value).some((item) => /^all\b/.test(item))
    ) {
      add("transition-all", shown, d);
    }
    if (d.property === "transition" || d.property === "transition-property") {
      for (const item of splitTop(value)) {
        const name = item.split(/\s+/)[0] ?? "";
        if (p.layoutProperties.includes(name)) add("transition-layout", shown, d, name);
      }
    }
    const replacement = p.physicalInline[d.property];
    if (replacement !== undefined)
      add("physical-inline", shown, d, `${d.property} -> ${replacement}`);
    const physicalValues = p.physicalValues[d.property];
    if (physicalValues !== undefined && physicalValues.includes(value))
      add("physical-inline", shown, d, `${d.property}: ${value}`);
    const isFontSize =
      d.property === "font-size" ||
      d.property === "font" ||
      (isCustom && /^--(font-size|text|step|type|fs)\b/.test(d.property));
    if (isFontSize && /\d(\.\d+)?px\b/.test(value))
      add("px-font-size", shown, d, `${d.property}: ${d.value}`);
    if (
      (d.property === "height" || d.property === "block-size") &&
      /^\d*\.?\d+(px|rem|em)$/.test(value) &&
      !/^0+(\.0+)?[a-z]+$/.test(value)
    ) {
      const siblings = byBlock.get(innermost) ?? [];
      const sizedBothWays = siblings.some(
        (s) =>
          (s.property === "width" || s.property === "inline-size") &&
          /^\d*\.?\d+(px|rem|em)$/.test(s.value),
      );
      if (!sizedBothWays && !token) add("fixed-height", shown, d, `${d.property}: ${d.value}`);
    }
    if (/\dvh\b/.test(value)) add("vh-unit", shown, d, d.value);
    if (d.property === "z-index" && /^-?\d+$/.test(value) && Number(value) > p.maxZIndex)
      add("z-index-war", shown, d, value);
    if (!token && (p.colourProperties.includes(d.property) || isCustom) && hasRawColour(value, p))
      add("raw-colour", shown, d, d.value);
    const family = token ? undefined : propertyFamily(d.property);
    if (family !== undefined) {
      const values = tokenValues.get(family);
      for (const word of value.split(/[\s,()/]+/)) {
        const name = values?.get(word);
        if (name !== undefined) add("raw-value-has-token", shown, d, `${word} is ${name}`);
      }
    }
    if (
      !token &&
      !reducedMotionBlock &&
      /^(transition|transition-duration|animation|animation-duration)$/.test(d.property)
    ) {
      const literal = value
        .match(/(?<![\w-])\d*\.?\d+m?s\b/g)
        ?.find((duration) => !/^0+(\.0+)?m?s$/.test(duration));
      if (literal !== undefined) add("literal-duration", shown, d, literal);
    }
    if (
      d.property === "animation-timeline" &&
      !/^(auto|none)$/.test(value) &&
      !inside(d.context, "media", /prefers-reduced-motion\s*:\s*no-preference/)
    ) {
      add("scroll-timeline-without-query", shown, d, d.value);
    }
  }
}

function hasNestedHas(prelude: string): boolean {
  let index = prelude.indexOf(":has(");
  while (index !== -1) {
    let depth = 0;
    let end = index + 4;
    for (; end < prelude.length; end += 1) {
      if (prelude[end] === "(") depth += 1;
      if (prelude[end] === ")") {
        depth -= 1;
        if (depth === 0) break;
      }
    }
    if (prelude.slice(index + 5, end).includes(":has(")) return true;
    index = prelude.indexOf(":has(", index + 1);
  }
  return false;
}

function hasRawColour(value: string, p: Parameters): boolean {
  if (HEX.test(value)) return true;
  // A colour function that is not only a relative colour from a token.
  for (const match of value.matchAll(new RegExp(COLOUR_FUNCTION.source, "gi"))) {
    const rest = value.slice((match.index ?? 0) + match[0].length);
    if (!/^\s*from\s+var\(/.test(rest)) return true;
  }
  const words = value
    .replace(/color-mix\([^)]*\)/g, (mix) => mix.replace(/\b(black|white)\b/g, ""))
    .split(/[^a-z-]+/);
  return words.some(
    (word) =>
      p.namedColours.includes(word) &&
      !p.allowedColourWords.includes(word) &&
      !p.systemColours.includes(word),
  );
}

function checkProject(files: readonly CssFile[], add: Add): void {
  const all = files.flatMap((file) => file.sheet.declarations.map((d) => ({ file, d })));
  const blocks = files.flatMap((file) => file.sheet.blocks.map((block) => ({ file, block })));

  const animates = all.find(
    ({ d }) =>
      /^(transition|animation|animation-name)$/.test(d.property) &&
      !/^(none|0s)$/.test(d.value.trim()),
  );
  const reduced = blocks.some(
    ({ block }) => block.atName === "media" && /prefers-reduced-motion/.test(block.prelude),
  );
  if (animates !== undefined && !reduced)
    add("reduced-motion-missing", animates.file.shown, animates.d);

  const lightDark = all.find(({ d }) => /light-dark\(/i.test(d.value));
  const scheme = all.some(({ d }) => d.property === "color-scheme");
  if (lightDark !== undefined && !scheme)
    add("light-dark-without-scheme", lightDark.file.shown, lightDark.d);

  const registered = new Set(
    blocks
      .filter(({ block }) => block.atName === "property")
      .map(({ block }) => /@property\s+(--[\w-]+)/.exec(block.prelude)?.[1] ?? ""),
  );
  for (const { file, d } of all) {
    if (registered.has(d.property) && (/light-dark\(/i.test(d.value) || CQ_UNIT.test(d.value)))
      add("registered-freezes", file.shown, d, d.property);
  }

  const declared = new Set<string>();
  for (const file of files) {
    for (const statement of file.sheet.statements) {
      if (statement.atName !== "layer") continue;
      for (const name of statement.text.replace(/^@layer/i, "").split(","))
        declared.add(name.trim());
    }
  }
  const layered = blocks.filter(
    ({ block }) =>
      block.atName === "layer" && !block.context.some((outer) => outer.atName === "layer"),
  );
  const imports = files.flatMap((file) =>
    file.sheet.statements
      .filter((s) => s.atName === "import" && /layer\(/.test(s.text))
      .map((s) => ({ file, s, name: /layer\(([\w.-]+)\)/.exec(s.text)?.[1] ?? "" })),
  );
  if (declared.size === 0 && (layered.length > 0 || imports.length > 0)) {
    const first = layered[0];
    if (first !== undefined) add("layer-order-missing", first.file.shown, first.block);
    else if (imports[0] !== undefined)
      add("layer-order-missing", imports[0].file.shown, imports[0].s);
    return;
  }
  for (const { file, block } of layered) {
    const name =
      block.prelude
        .replace(/^@layer/i, "")
        .trim()
        .split(".")[0] ?? "";
    if (name !== "" && !declared.has(name)) add("undeclared-layer", file.shown, block, name);
  }
  for (const { file, s, name } of imports) {
    if (name !== "" && !declared.has(name.split(".")[0] ?? ""))
      add("undeclared-layer", file.shown, s, name);
  }
}

/** Comments blanked, strings kept: a pattern inside a comment is not code. */
function blankCodeComments(text: string): string {
  let out = "";
  let index = 0;
  let quote: string | null = null;
  while (index < text.length) {
    const char = text[index] ?? "";
    const next = text[index + 1] ?? "";
    if (quote !== null) {
      out += char;
      if (char === "\\") {
        out += next;
        index += 2;
        continue;
      }
      if (char === quote) quote = null;
      index += 1;
      continue;
    }
    if (char === '"' || char === "'" || char === "`") {
      quote = char;
      out += char;
      index += 1;
      continue;
    }
    if (char === "/" && next === "/") {
      while (index < text.length && text[index] !== "\n") {
        out += " ";
        index += 1;
      }
      continue;
    }
    if (char === "/" && next === "*") {
      const end = text.indexOf("*/", index + 2);
      const stop = end === -1 ? text.length : end + 2;
      for (; index < stop; index += 1) out += text[index] === "\n" ? "\n" : " ";
      continue;
    }
    out += char;
    index += 1;
  }
  return out;
}

function positionAt(text: string, offset: number): { line: number; column: number } {
  const before = text.slice(0, offset);
  const line = before.split("\n").length;
  return { line, column: offset - before.lastIndexOf("\n") };
}

function checkCode(text: string, shown: string, p: Parameters, add: Add): void {
  const code = blankCodeComments(text);
  for (const match of code.matchAll(
    /(?:from\s+|require\(\s*|import\(\s*|import\s+)["']([^"']+)["']/g,
  )) {
    const name = match[1] ?? "";
    if (p.cssInJsPackages.some((pkg) => name === pkg || name.startsWith(`${pkg}/`)))
      add("css-in-js", shown, positionAt(code, match.index ?? 0), name);
  }
  for (const match of code.matchAll(/\bstyle=\{\{([\s\S]*?)\}\}/g)) {
    const body = match[1] ?? "";
    const keys = [...body.matchAll(/(?:^|[,{\s])(["']?)([\w$-]+)\1\s*:/g)].map(
      (key) => key[2] ?? "",
    );
    if (keys.some((key) => !key.startsWith("--")))
      add("inline-style", shown, positionAt(code, match.index ?? 0), keys.join(", "));
  }
  for (const match of code.matchAll(
    /\.style\.(?!setProperty\b|removeProperty\b|getPropertyValue\b)([a-zA-Z]+)\s*=(?!=)/g,
  )) {
    add("style-assignment", shown, positionAt(code, match.index ?? 0), match[1] ?? "");
  }
  for (const match of code.matchAll(/\.style\.setProperty\(\s*["'](?!--)([\w-]+)/g)) {
    add("style-assignment", shown, positionAt(code, match.index ?? 0), match[1] ?? "");
  }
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
