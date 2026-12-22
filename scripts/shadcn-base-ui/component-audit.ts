#!/usr/bin/env bun
/**
 * Checks a component library built the shadcn way on Base UI against the
 * rules of this topic: no Radix and no utility-class framework, no code
 * left over from the shadcn CLI, popups assembled with their portal and
 * positioner, dialogs with a title, links not rendered through a button,
 * component styles over tokens, and the package list.
 *
 *   bun component-audit.ts [paths...] [--root <dir>] [--fail-on error|warning|none]
 *                          [--rules <file>] [--json]
 *
 * paths      files or folders. Default: src/ under the root. Folders named
 *            node_modules, dist, build, coverage, out and folders that
 *            start with a dot are skipped. Files: .ts .tsx .js .jsx .css.
 * --root     the project folder with package.json. Default: the current
 *            folder. Its package.json and components.json are checked.
 * --fail-on  the lowest severity that makes the exit code 1. Default: error.
 * --rules    the rule list. Default: assets/shadcn-base-ui/audit-rules.json
 *            of this skill.
 * --json     print one JSON object instead of lines.
 *
 * A finding is accepted on purpose with a comment on the line itself or on
 * the line above: `component-audit-ignore <rule-id>: <reason>`. The reason
 * is required; a marker without one is itself an error
 * (`ignore-without-reason`) and silences nothing. A marker that silences no
 * finding on its line or the next is an error too (`ignore-unused`): the
 * exception it records no longer applies.
 *
 * The audit matches regular expressions after blanking comments, and it
 * reads the structure of a popup within one file. It does not run the type
 * checker or render anything. A wrapper that assembles a popup across
 * several files can be reported although it is right: read each finding
 * before changing code.
 *
 * Exit codes:
 *   0  no finding at or above the --fail-on severity
 *   1  at least one finding at or above it (each is listed)
 *   2  input error (missing path, no .ts, .tsx, .js, .jsx, .mts, .mjs or
 *      .css file under the paths, unreadable rule file, bad argument)
 *
 * Needs only Bun. It reads files and changes nothing.
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

const USAGE = `Usage: bun component-audit.ts [paths...] [--root <dir>] [--fail-on error|warning|none] [--rules <file>] [--json]

Checks components built on Base UI with CSS Modules against the rules of
the topic shadcn-base-ui: no Radix, no utility classes, no CLI leftovers,
popups with portal and positioner, dialogs with a title, tokens in styles.

Examples:
  bun component-audit.ts                       audit src/ of the current project
  bun component-audit.ts src/components --json one folder, JSON output
  bun component-audit.ts --fail-on warning     fail on warnings too

Exit codes: 0 nothing at or above --fail-on, 1 findings, 2 input error.`;

type Severity = "warning" | "error";
const RANK: Record<Severity | "none", number> = { warning: 1, error: 2, none: 3 };

interface Rule {
  readonly id: string;
  readonly files: "code" | "css" | "module";
  readonly severity: Severity;
  readonly pattern: string;
  readonly message: string;
  readonly fix: string;
  readonly reference: string;
}

interface RuleFile {
  readonly rules: readonly Rule[];
  readonly packages: readonly { readonly name: string; readonly reason: string }[];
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

class InputError extends Error {}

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
  let root = process.cwd();
  let failOn: Severity | "none" = "error";
  let rules = join(dirname(import.meta.dir), "..", "assets", "shadcn-base-ui", "audit-rules.json");
  let json = false;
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
    else if (arg === "--json") json = true;
    else if (arg === "--fail-on") {
      const level = value();
      if (level !== "error" && level !== "warning" && level !== "none")
        throw new InputError(`--fail-on: unknown level ${level}`);
      failOn = level;
    } else if (arg.startsWith("--")) throw new InputError(`unknown option ${arg}`);
    else paths.push(resolve(arg));
  }
  if (paths.length === 0) paths.push(join(root, "src"));
  return { paths, root, failOn, rules, json };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isRule(value: unknown): value is Rule {
  if (!isRecord(value)) return false;
  const { id, files, severity, pattern, message, fix, reference } = value;
  return (
    typeof id === "string" &&
    (files === "code" || files === "css" || files === "module") &&
    (severity === "error" || severity === "warning") &&
    typeof pattern === "string" &&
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
        isRecord(entry) && typeof entry["name"] === "string" && typeof entry["reason"] === "string",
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
    if (statSync(child).isDirectory()) collect(child, out);
    else if ((CODE_FILE.test(name) && !name.endsWith(".d.ts")) || CSS_FILE.test(name))
      out.push(child);
  }
}

/** Replaces comments with spaces, keeping line numbers. Strings are kept. */
function blankComments(text: string, css: boolean): string {
  const block = text.replace(/\/\*[\s\S]*?\*\//g, (match) => match.replace(/[^\n]/g, " "));
  if (css) return block;
  return block.replace(
    /(^|[^:"'`\\])\/\/[^\n]*/g,
    (match, lead: string) => lead + " ".repeat(match.length - lead.length),
  );
}

function lineOf(text: string, offset: number): number {
  let line = 1;
  for (let index = 0; index < offset; index += 1) if (text.charCodeAt(index) === 10) line += 1;
  return line;
}

/** Maps local names to Base UI component folders: `Dialog as DialogPrimitive` from "@base-ui/react/dialog". */
function baseUiImports(text: string): Map<string, string> {
  const names = new Map<string, string>();
  const importPattern = /import\s*\{([^}]*)\}\s*from\s*["']@base-ui\/react\/([\w-]+)["']/g;
  for (const match of text.matchAll(importPattern)) {
    const [, list, component] = match;
    if (list === undefined || component === undefined) continue;
    for (const part of list.split(",")) {
      const [, local] = /^\s*(?:type\s+)?\w+(?:\s+as\s+(\w+))?\s*$/.exec(part) ?? [];
      const name = local ?? part.trim().replace(/^type\s+/, "");
      if (name !== "") names.set(name, component);
    }
  }
  return names;
}

function structuralFindings(file: string, text: string): Finding[] {
  const findings: Finding[] = [];
  const shown = file;
  for (const [local, component] of baseUiImports(text)) {
    const popup = new RegExp(`<${local}\\.Popup\\b`).exec(text);
    if (popup === null) continue;
    const line = lineOf(text, popup.index);
    const has = (part: string) => new RegExp(`<${local}\\.${part}\\b`).test(text);
    if (!has("Portal")) {
      findings.push({
        rule: "popup-without-portal",
        severity: "error",
        file: shown,
        line,
        message: `${local}.Popup is not inside ${local}.Portal in this file; Base UI throws "Portal is missing" when it opens`,
        fix: `Wrap it: <${local}.Portal>${POSITIONED.has(component) ? `<${local}.Positioner>` : ""}<${local}.Popup>`,
        reference: "references/shadcn-base-ui/overlays.md",
      });
    }
    if (POSITIONED.has(component) && !has("Positioner")) {
      findings.push({
        rule: "popup-without-positioner",
        severity: "error",
        file: shown,
        line,
        message: `${local}.Popup has no ${local}.Positioner in this file; Base UI throws "PositionerContext is missing" when it opens`,
        fix: `Put <${local}.Positioner> between the portal and the popup; side, align and offsets go on it`,
        reference: "references/shadcn-base-ui/overlays.md",
      });
    }
    if (MODAL.has(component) && !has("Title")) {
      findings.push({
        rule: "dialog-without-title",
        severity: "warning",
        file: shown,
        line,
        message: `${local}.Popup has no ${local}.Title in this file; a dialog without a title has no accessible name`,
        fix: `Render <${local}.Title> inside the popup (hide it visually if the design has none)`,
        reference: "references/shadcn-base-ui/accessibility.md",
      });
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
  const deps = new Set<string>();
  for (const key of [
    "dependencies",
    "devDependencies",
    "peerDependencies",
    "optionalDependencies",
  ]) {
    const block = fields[key];
    if (block !== null && typeof block === "object")
      for (const name of Object.keys(block)) deps.add(name);
  }
  const shown = relative(process.cwd(), manifest) || "package.json";
  for (const name of deps) {
    const banned = ruleFile.packages.find((entry) => entry.name === name);
    const prefixed = ruleFile.packagePrefixes.find((entry) => name.startsWith(entry.prefix));
    const reason = banned?.reason ?? prefixed?.reason;
    if (reason !== undefined) {
      findings.push({
        rule: "banned-package",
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

const IGNORE = /component-audit-ignore\s+([\w-]+)(?::\s*(\S.*))?/;

interface Marker {
  readonly line: number;
  readonly rule: string;
  used: boolean;
}

/** The ignore markers of a file, each with the 1-based line it stands on; a marker without a reason is reported instead. */
function ignoreMarkers(raw: string, shown: string, findings: Finding[]): Marker[] {
  const markers: Marker[] = [];
  raw.split("\n").forEach((line, index) => {
    const marker = IGNORE.exec(line);
    if (marker === null) return;
    if (marker[2] === undefined) {
      findings.push({
        rule: "ignore-without-reason",
        severity: "error",
        file: shown,
        line: index + 1,
        message: `component-audit-ignore ${marker[1]} has no reason`,
        fix: "Write the reason after a colon, or remove the marker and fix the code",
        reference: "references/shadcn-base-ui/overview.md",
      });
      return;
    }
    const rule = marker[1];
    if (rule !== undefined) markers.push({ line: index + 1, rule, used: false });
  });
  return markers;
}

/** Drops the findings a marker on their line or the line above accepts, and marks those markers used. */
function accept(findings: readonly Finding[], markers: readonly Marker[]): Finding[] {
  return findings.filter((finding) => {
    const marker = markers.find(
      (m) => m.rule === finding.rule && (m.line === finding.line || m.line === finding.line - 1),
    );
    if (marker === undefined) return true;
    marker.used = true;
    return false;
  });
}

function main(argv: readonly string[]): number {
  const options = parseArgs(argv);
  const ruleFile = loadRules(options.rules);
  const compiled = ruleFile.rules.map((rule) => {
    try {
      return { rule, regex: new RegExp(rule.pattern) };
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

  const findings: Finding[] = checkPackage(options.root, ruleFile);
  for (const file of files) {
    const css = CSS_FILE.test(file);
    const module = file.endsWith(".module.css");
    const raw = readFileSync(file, "utf8");
    const text = blankComments(raw, css);
    const shown = relative(process.cwd(), file) || file;
    const lines = text.split("\n");
    const fileFindings: Finding[] = [];
    const markers = ignoreMarkers(raw, shown, findings);
    for (const { rule, regex } of compiled) {
      const applies = rule.files === "code" ? !css : rule.files === "css" ? css : module;
      if (!applies) continue;
      lines.forEach((line, index) => {
        if (regex.test(line)) {
          fileFindings.push({
            rule: rule.id,
            severity: rule.severity,
            file: shown,
            line: index + 1,
            message: rule.message,
            fix: rule.fix,
            reference: rule.reference,
          });
        }
      });
    }
    if (!css) fileFindings.push(...structuralFindings(shown, text));
    findings.push(...accept(fileFindings, markers));
    for (const marker of markers.filter((m) => !m.used)) {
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
      JSON.stringify({ files: files.length, findings, failing: failing.length }, null, 2),
    );
  } else {
    for (const finding of findings) {
      console.log(
        `${finding.file}:${finding.line}: ${finding.severity} ${finding.rule}: ${finding.message}`,
      );
      console.log(`  fix: ${finding.fix} (${finding.reference})`);
    }
    console.log(
      `${files.length} file(s), ${findings.length} finding(s), ${failing.length} at or above ${options.failOn}`,
    );
  }
  return failing.length > 0 ? 1 : 0;
}

try {
  process.exit(main(process.argv.slice(2)));
} catch (error) {
  if (error instanceof InputError) {
    console.error(`component-audit: ${error.message}`);
    console.error("Run with --help for usage.");
    process.exit(2);
  }
  throw error;
}
