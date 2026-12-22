#!/usr/bin/env bun
/**
 * Checks the import structure of a TypeScript project against a declared
 * list of layers.
 *
 *   bun layer-check.ts [--config layers.json] [--json]
 *
 * The configuration (see templates/quality-gates/layers.json and
 * assets/quality-gates/layers.schema.json) names the folders to scan and
 * the layers from the lowest to the highest. The check then reports:
 *
 *   upward       a file imports a file of a higher layer. Type-only
 *                imports count: they cost nothing at run time and still
 *                tie the lower layer to the upper one
 *   past-door    a file outside a module folder imports a file inside it
 *                that is not the entry (index.ts) of the module
 *   cycle        files that import each other, directly or in a ring
 *   unassigned   a scanned file belongs to no layer. A new folder must be
 *                classified by a person, not pass because nobody listed it
 *   unresolved   a relative or aliased import that points at no file
 *   stale-allow  an entry of the "allow" list that no longer matches a
 *                finding. The exception is over; remove the entry
 *   stale-ignore a pattern of the "ignore" list that matches no file under
 *                "include". What it left out is gone; remove the pattern
 *   expired-allow  an entry of the "allow" list whose "until" date passed
 *
 * It fails closed. A configuration that scans no file, a layer whose
 * folder does not exist, an "allow" entry without a reason: each is an
 * error, never an empty result that looks like a pass.
 *
 * Imports are read from the text by a scanner that skips comments,
 * strings, template literals and regular expressions, and that knows
 * these shapes: `import ... from`, `import "..."`, `export ... from`,
 * `import("...")` and `require("...")` with a literal path. An import
 * whose path is computed cannot be checked and is not reported. Imports
 * of packages from node_modules are not layered.
 *
 * Exit codes:
 *   0  no finding
 *   1  at least one finding (each is listed)
 *   2  input error (no configuration, a broken configuration, nothing to
 *      scan, bad argument)
 *
 * Needs only Bun. It reads files and changes nothing.
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

const USAGE = `Usage: bun layer-check.ts [--config layers.json] [--json]

Checks imports against the layers declared in the configuration.

Examples:
  bun layer-check.ts
  bun layer-check.ts --config packages/api/layers.json --json

Exit codes: 0 no finding, 1 findings, 2 input error.`;

class InputError extends Error {}

interface LayerConfig {
  readonly name: string;
  readonly paths: readonly string[];
}

interface AllowEntry {
  readonly from: string;
  readonly to: string;
  readonly reason: string;
  readonly until?: string;
}

interface Config {
  readonly include: readonly string[];
  readonly ignore: readonly string[];
  readonly layers: readonly LayerConfig[];
  readonly doors: readonly string[];
  readonly aliases: Readonly<Record<string, string>>;
  readonly allow: readonly AllowEntry[];
}

type Kind =
  | "upward"
  | "past-door"
  | "cycle"
  | "unassigned"
  | "unresolved"
  | "stale-allow"
  | "stale-ignore"
  | "expired-allow";

interface Finding {
  readonly kind: Kind;
  readonly file: string;
  readonly line?: number;
  readonly detail: string;
}

interface Edge {
  readonly from: string;
  readonly to: string;
  readonly line: number;
  readonly typeOnly: boolean;
}

const SOURCE_FILE = /\.[cm]?tsx?$/;
const DECLARATION_FILE = /\.d\.[cm]?ts$/;
const LEFT_OUT_FOLDERS = new Set(["node_modules", "dist", "build", "coverage", "out"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringList(value: unknown, name: string, required: boolean): string[] {
  if (value === undefined && !required) return [];
  const problem = new InputError(`"${name}" must be a list of non-empty strings`);
  if (!Array.isArray(value)) throw problem;
  const items: readonly unknown[] = value;
  return items.map((item) => {
    if (typeof item !== "string" || item === "") throw problem;
    return item;
  });
}

function readConfig(path: string): Config {
  if (!existsSync(path)) throw new InputError(`the configuration ${path} does not exist`);
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new InputError(
      `${path} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (!isRecord(raw)) throw new InputError(`${path} must hold an object`);

  const include = stringList(raw["include"], "include", true);
  if (include.length === 0) throw new InputError(`"include" names no folder`);

  if (!Array.isArray(raw["layers"]) || raw["layers"].length === 0)
    throw new InputError(`"layers" must be a list with at least one layer`);
  const layers = raw["layers"].map((layer, index): LayerConfig => {
    if (!isRecord(layer) || typeof layer["name"] !== "string" || layer["name"] === "") {
      throw new InputError(`layer ${index + 1} needs a "name"`);
    }
    const paths = stringList(layer["paths"], `layers[${index}].paths`, true);
    if (paths.length === 0) throw new InputError(`layer "${layer["name"]}" names no path`);
    return { name: layer["name"], paths };
  });
  const names = layers.map((layer) => layer.name);
  if (new Set(names).size !== names.length) throw new InputError(`two layers have the same name`);

  const aliasesRaw = raw["aliases"] ?? {};
  if (!isRecord(aliasesRaw))
    throw new InputError(`"aliases" must map an import prefix to a folder`);
  const aliases: Record<string, string> = {};
  for (const [prefix, target] of Object.entries(aliasesRaw)) {
    if (typeof target !== "string")
      throw new InputError(`"aliases" must map an import prefix to a folder`);
    aliases[prefix] = target;
  }

  const allowRaw = raw["allow"] ?? [];
  if (!Array.isArray(allowRaw)) throw new InputError(`"allow" must be a list`);
  const allow = allowRaw.map((entry, index): AllowEntry => {
    if (!isRecord(entry) || typeof entry["from"] !== "string" || typeof entry["to"] !== "string") {
      throw new InputError(`allow entry ${index + 1} needs "from" and "to"`);
    }
    if (typeof entry["reason"] !== "string" || entry["reason"].trim().length < 10) {
      throw new InputError(
        `allow entry ${index + 1} (${entry["from"]} -> ${entry["to"]}) needs a "reason" a reviewer can test`,
      );
    }
    const until = entry["until"];
    if (until !== undefined && (typeof until !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(until))) {
      throw new InputError(`allow entry ${index + 1}: "until" must be a date such as 2027-01-31`);
    }
    return {
      from: entry["from"],
      to: entry["to"],
      reason: entry["reason"],
      ...(until === undefined ? {} : { until }),
    };
  });

  return {
    include,
    ignore: stringList(raw["ignore"], "ignore", false),
    layers,
    doors: stringList(raw["doors"], "doors", false),
    aliases,
    allow,
  };
}

/** A small glob: `**` crosses folders, `*` stays inside one name. It also matches everything below the path, unless `folderOnly` is set. */
function globToRegExp(pattern: string, folderOnly = false): RegExp {
  const clean = pattern.replace(/^\.\//, "").replace(/\/+$/, "");
  let source = "";
  for (let index = 0; index < clean.length; index += 1) {
    const char = clean.charAt(index);
    if (char === "*" && clean[index + 1] === "*") {
      source += ".*";
      index += clean[index + 2] === "/" ? 2 : 1;
    } else if (char === "*") source += "[^/]*";
    else source += char.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(folderOnly ? `^${source}$` : `^${source}(?:/.*)?$`);
}

function walk(dir: string, into: string[]): void {
  for (const name of readdirSync(dir).toSorted()) {
    if (name.startsWith(".") || LEFT_OUT_FOLDERS.has(name)) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, into);
    else if (SOURCE_FILE.test(name) && !DECLARATION_FILE.test(name)) into.push(path);
  }
}

interface RawImport {
  readonly specifier: string;
  readonly line: number;
  readonly typeOnly: boolean;
}

const spaces = (text: string): string => text.replace(/[^\n]/g, " ");

/**
 * Blanks comments, template text and regular expressions, and the inside of
 * quoted strings. Offsets stay. The marks of a template literal (backtick,
 * `${`, `}`) stay too: they decide whether a slash after them divides or
 * starts a regular expression.
 */
function blank(source: string): string {
  let out = "";
  let index = 0;
  const templates: number[] = [];
  const templateText = (): void => {
    let end = index;
    while (end < source.length) {
      const char = source[end];
      if (char === "\\") end += 2;
      else if (char === "`") {
        out += `${spaces(source.slice(index, end))}\``;
        index = end + 1;
        templates.pop();
        return;
      } else if (char === "$" && source[end + 1] === "{") {
        out += `${spaces(source.slice(index, end))}\${`;
        index = end + 2;
        templates[templates.length - 1] = 0;
        return;
      } else end += 1;
    }
    out += spaces(source.slice(index));
    index = source.length;
  };
  while (index < source.length) {
    const char = source.charAt(index);
    const next = source[index + 1];
    if (char === "/" && (next === "/" || next === "*")) {
      const close = next === "/" ? source.indexOf("\n", index) : source.indexOf("*/", index + 2);
      const end = close < 0 ? source.length : next === "/" ? close : close + 2;
      out += spaces(source.slice(index, end));
      index = end;
    } else if (char === '"' || char === "'") {
      let end = index + 1;
      while (end < source.length && source[end] !== char && source[end] !== "\n")
        end += source[end] === "\\" ? 2 : 1;
      out += char + spaces(source.slice(index + 1, end)) + (source[end] === char ? char : "");
      index = end + 1;
    } else if (char === "`") {
      templates.push(0);
      out += char;
      index += 1;
      templateText();
    } else if (char === "{" && templates.length > 0) {
      templates[templates.length - 1] = (templates.at(-1) ?? 0) + 1;
      out += char;
      index += 1;
    } else if (char === "}" && templates.length > 0) {
      const depth = templates.at(-1) ?? 0;
      if (depth === 0) {
        out += char;
        index += 1;
        templateText();
      } else {
        templates[templates.length - 1] = depth - 1;
        out += char;
        index += 1;
      }
    } else if (
      char === "/" &&
      /[=(,:;!&|?{}[\n+\-*%<>~^]$|\b(return|typeof|case|in|of|throw|await)$/.test(
        out.trimEnd() || "\n",
      )
    ) {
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
      out += spaces(source.slice(index, end + 1));
      index = end + 1;
    } else {
      out += char;
      index += 1;
    }
  }
  return out;
}

/** In the blanked text a quoted string is a pair of quotes around spaces; the real text is read from the source. */
const IMPORT_SHAPES: readonly RegExp[] = [
  /(?<![\w.$])(import|export)\b(\s+type\b)?[^;'"]*?\bfrom\s*(["'])( *)\3/g,
  /(?<![\w.$])(import)()\s*(["'])( *)\3/g,
  /(?<![\w.$])(import|require)()\s*\(\s*(["'])( *)\3\s*\)/g,
];

function importsOf(source: string): RawImport[] {
  const code = blank(source);
  const found: RawImport[] = [];
  for (const shape of IMPORT_SHAPES) {
    for (const match of code.matchAll(shape)) {
      const [statement, , , marker, quoted] = match;
      if (marker === undefined || quoted === undefined) continue;
      const start = match.index + statement.lastIndexOf(marker) - quoted.length;
      const specifier = source.slice(start, start + quoted.length);
      if (specifier === "") continue;
      const typeOnly =
        (match[2] ?? "") !== "" ||
        // `import { type A, type B } from`: every name carries the modifier.
        /^\s*(import|export)\s*\{\s*(type\s+[\w$]+(\s+as\s+[\w$]+)?\s*,?\s*)+\}\s*from/.test(
          statement,
        );
      found.push({ specifier, line: source.slice(0, match.index).split("\n").length, typeOnly });
    }
  }
  return found;
}

function resolveImport(
  root: string,
  fromFile: string,
  specifier: string,
  aliases: Readonly<Record<string, string>>,
): string | null | undefined {
  let base: string | undefined;
  if (specifier.startsWith(".")) base = resolve(dirname(fromFile), specifier);
  else {
    const prefix = Object.keys(aliases)
      .filter((alias) => specifier === alias.replace(/\/$/, "") || specifier.startsWith(alias))
      .toSorted((a, b) => b.length - a.length)[0];
    const target = prefix === undefined ? undefined : aliases[prefix];
    if (prefix === undefined || target === undefined) return undefined; // a package: not layered
    base = resolve(root, target, specifier.slice(prefix.length));
  }
  const candidates = [
    base,
    base.replace(/\.([cm]?)js(x?)$/, ".$1ts$2"),
    `${base}.ts`,
    `${base}.tsx`,
    join(base, "index.ts"),
    join(base, "index.tsx"),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  // A file of another kind (JSON, CSS, an image) exists and is not layered.
  return existsSync(base) ? undefined : null;
}

/** A number the walk of `cycles` has set before it reads it. */
function read(map: ReadonlyMap<string, number>, node: string): number {
  const value = map.get(node);
  if (value === undefined) throw new Error(`cycles: ${node} was not visited`);
  return value;
}

/** Strongly connected components with more than one file (Tarjan, iterative enough for source trees). */
function cycles(graph: ReadonlyMap<string, readonly string[]>): string[][] {
  let counter = 0;
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const result: string[][] = [];
  const visit = (node: string): void => {
    index.set(node, counter);
    low.set(node, counter);
    counter += 1;
    stack.push(node);
    onStack.add(node);
    for (const next of graph.get(node) ?? []) {
      if (!index.has(next)) {
        visit(next);
        low.set(node, Math.min(read(low, node), read(low, next)));
      } else if (onStack.has(next)) low.set(node, Math.min(read(low, node), read(index, next)));
    }
    if (low.get(node) === index.get(node)) {
      const component: string[] = [];
      for (;;) {
        const member = stack.pop();
        if (member === undefined) break;
        onStack.delete(member);
        component.push(member);
        if (member === node) break;
      }
      if (component.length > 1) result.push(component.toSorted());
    }
  };
  for (const node of [...graph.keys()].toSorted()) if (!index.has(node)) visit(node);
  return result;
}

function main(): number {
  const argv = process.argv.slice(2);
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(USAGE);
    return 0;
  }
  let configPath = "layers.json";
  let json = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--json") json = true;
    else if (arg === "--config") {
      const value = argv[i + 1];
      if (value === undefined) throw new InputError("--config needs a file");
      configPath = value;
      i += 1;
    } else throw new InputError(`unknown argument ${arg}`);
  }

  const configFile = resolve(configPath);
  const config = readConfig(configFile);
  const root = dirname(configFile);
  const shown = (file: string): string => relative(root, file).split("\\").join("/");

  // Collect the files. A folder that is named and missing is an error, not an empty scan.
  const files: string[] = [];
  for (const folder of config.include) {
    const path = resolve(root, folder);
    if (!existsSync(path)) throw new InputError(`"include" names ${folder}, which does not exist`);
    if (statSync(path).isDirectory()) walk(path, files);
    else files.push(path);
  }
  const ignore = config.ignore.map((pattern) => ({ pattern, test: globToRegExp(pattern) }));
  const collected = [...new Set(files)];
  const scanned = collected
    .filter((file) => !ignore.some(({ test }) => test.test(shown(file))))
    .toSorted();
  // An ignore pattern that leaves out nothing is a stale exception, like an unused allow entry.
  const staleIgnores = ignore.filter(
    ({ test }) => !collected.some((file) => test.test(shown(file))),
  );
  if (scanned.length === 0)
    throw new InputError(`no TypeScript file to scan under ${config.include.join(", ")}`);

  // Layers: every path of every layer must match at least one scanned file.
  const layerPatterns = config.layers.map((layer) =>
    layer.paths.map((path) => ({ path, pattern: globToRegExp(path) })),
  );
  for (const [index, patterns] of layerPatterns.entries()) {
    for (const { path, pattern } of patterns) {
      if (!scanned.some((file) => pattern.test(shown(file)))) {
        throw new InputError(
          `layer "${config.layers[index]?.name}" names ${path}, which matches no scanned file`,
        );
      }
    }
  }
  /** The layer of a file: the most specific path that matches, so a file can be lifted out of its folder's layer. */
  const layerOf = (file: string): number | undefined => {
    let best: { layer: number; length: number } | undefined;
    for (const [index, patterns] of layerPatterns.entries()) {
      for (const { path, pattern } of patterns) {
        if (pattern.test(shown(file)) && (best === undefined || path.length > best.length))
          best = { layer: index, length: path.length };
      }
    }
    return best?.layer;
  };

  const doorPatterns = config.doors.map((door) => globToRegExp(door, true));
  /** The module folder a file sits in, when its path starts with a door pattern. */
  const moduleOf = (file: string): string | undefined => {
    const parts = shown(file).split("/");
    for (let depth = parts.length - 1; depth >= 1; depth -= 1) {
      const folder = parts.slice(0, depth).join("/");
      if (doorPatterns.some((pattern) => pattern.test(folder))) return folder;
    }
    return undefined;
  };

  const findings: Finding[] = [];
  const edges: Edge[] = [];
  const scannedSet = new Set(scanned);

  for (const file of scanned) {
    if (layerOf(file) === undefined) {
      findings.push({
        kind: "unassigned",
        file: shown(file),
        detail: "belongs to no layer. Add its folder to a layer in the configuration",
      });
    }
    for (const found of importsOf(readFileSync(file, "utf8"))) {
      const target = resolveImport(root, file, found.specifier, config.aliases);
      if (target === undefined) continue;
      if (target === null) {
        findings.push({
          kind: "unresolved",
          file: shown(file),
          line: found.line,
          detail: `"${found.specifier}" points at no file`,
        });
        continue;
      }
      if (!scannedSet.has(target)) continue; // outside the scanned folders or ignored
      edges.push({ from: file, to: target, line: found.line, typeOnly: found.typeOnly });
    }
  }

  for (const edge of edges) {
    const from = layerOf(edge.from);
    const to = layerOf(edge.to);
    if (from !== undefined && to !== undefined && to > from) {
      findings.push({
        kind: "upward",
        file: shown(edge.from),
        line: edge.line,
        detail: `${config.layers[from]?.name} imports ${shown(edge.to)} of the higher layer ${config.layers[to]?.name}${edge.typeOnly ? " (type-only, still an edge)" : ""}`,
      });
    }
    const targetModule = moduleOf(edge.to);
    if (
      targetModule !== undefined &&
      moduleOf(edge.from) !== targetModule &&
      !/^index\.[cm]?tsx?$/.test(shown(edge.to).slice(targetModule.length + 1))
    ) {
      findings.push({
        kind: "past-door",
        file: shown(edge.from),
        line: edge.line,
        detail: `imports ${shown(edge.to)} from inside the module ${targetModule}. Import from its index`,
      });
    }
  }

  const graph = new Map<string, string[]>();
  for (const file of scanned) graph.set(file, []);
  for (const edge of edges) if (edge.from !== edge.to) graph.get(edge.from)?.push(edge.to);
  for (const component of cycles(graph)) {
    const [first = ""] = component;
    findings.push({
      kind: "cycle",
      file: shown(first),
      detail: `import each other: ${component.map(shown).join(", ")}`,
    });
  }

  // The allow list removes matching findings. An entry that removes nothing, or that expired, is a finding.
  const today = new Date().toISOString().slice(0, 10);
  const kept: Finding[] = [];
  const used = new Set<number>();
  const allowPatterns = config.allow.map((entry) => ({
    from: globToRegExp(entry.from),
    to: globToRegExp(entry.to),
  }));
  for (const finding of findings) {
    if (finding.kind !== "upward" && finding.kind !== "past-door") {
      kept.push(finding);
      continue;
    }
    const target = /imports (\S+)/.exec(finding.detail)?.[1] ?? "";
    const index = allowPatterns.findIndex(
      (entry) => entry.from.test(finding.file) && entry.to.test(target),
    );
    if (index < 0) kept.push(finding);
    else used.add(index);
  }
  for (const { pattern } of staleIgnores) {
    kept.push({
      kind: "stale-ignore",
      file: shown(configFile),
      detail: `${pattern} matches no file under "include" any more. Remove the pattern`,
    });
  }
  for (const [index, entry] of config.allow.entries()) {
    const label = `${entry.from} -> ${entry.to}`;
    if (!used.has(index))
      kept.push({
        kind: "stale-allow",
        file: shown(configFile),
        detail: `${label} matches no finding any more. Remove the entry`,
      });
    else if (entry.until !== undefined && entry.until < today) {
      kept.push({
        kind: "expired-allow",
        file: shown(configFile),
        detail: `${label} was allowed until ${entry.until}: ${entry.reason}`,
      });
    }
  }

  const summary = {
    files: scanned.length,
    imports: edges.length,
    layers: config.layers.map((layer) => layer.name),
    allowed: used.size,
  };
  if (json) console.log(JSON.stringify({ ...summary, findings: kept }, null, 2));
  else {
    console.log(
      `${summary.files} file(s), ${summary.imports} import(s) between them, layers from the lowest: ${summary.layers.join(" < ")}`,
    );
    if (used.size > 0) console.log(`${used.size} allowed exception(s) in use`);
    for (const finding of kept) {
      console.log(
        `${finding.kind.toUpperCase().padEnd(13)} ${finding.file}${finding.line === undefined ? "" : `:${finding.line}`}  ${finding.detail}`,
      );
    }
    console.log(kept.length === 0 ? "ok: no finding" : `${kept.length} finding(s)`);
  }
  return kept.length === 0 ? 0 : 1;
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
