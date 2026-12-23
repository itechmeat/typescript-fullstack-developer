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
 *                that is not the entry (index.ts) of the module. Both are
 *                judged by the path of the imported file, scanned or not
 *   cycle        files that import each other, directly or in a ring
 *   unassigned   a scanned file belongs to no layer. A new folder must be
 *                classified by a person, not pass because nobody listed it
 *   unresolved   a relative or aliased import that points at no file, or an
 *                import that begins with `#`, `@/` or `~/` and that no
 *                alias covers (one finding for each prefix, with the number)
 *   stale-allow  an entry of the "allow" list that no longer matches a
 *                finding. The exception is over; remove the entry
 *   stale-ignore a pattern of the "ignore" list that matches no file under
 *                "include". What it left out is gone; remove the pattern
 *   expired-allow  an entry of the "allow" list whose "until" date passed
 *
 * It fails closed. A configuration that scans no file, a layer whose
 * folder does not exist, a door that matches no folder, a key it does not
 * know, an "allow" entry without a reason: each is an error, never an
 * empty result that looks like a pass.
 *
 * Imports are read from the text by a scanner that skips comments,
 * strings, template literals, regular expressions and JSX text, and that
 * knows these shapes: `import ... from`, `import "..."`, `export ... from`,
 * `import("...")` and `require("...")` with a literal path.
 *
 * Not checked: an import whose path is computed, an import of a package or
 * a platform module, a prefix that looks like a package and stands in no
 * alias. A slash after `}` is taken for a regular expression when another
 * slash follows on the line. Not read: node_modules, dot files, and, listed in the output, declaration
 * files, .vue, .svelte, .astro and .mdx files, and folders named dist,
 * build, coverage or out or with a leading dot that "include" does not
 * name. An imported file in no layer is counted as not judged.
 *
 * Exit codes:
 *   0  no finding
 *   1  at least one finding (each is listed)
 *   2  input error (no configuration, a broken configuration, nothing to
 *      scan, a link that points nowhere, bad argument). With --json it is
 *      printed as { "error": "...", "findings": [] }
 *
 * Needs only Bun. It reads files and changes nothing.
 */

import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

const USAGE = `Usage: bun layer-check.ts [--config layers.json] [--json]

Checks imports against the layers declared in the configuration.

Examples:
  bun layer-check.ts
  bun layer-check.ts --config packages/api/layers.json --json

Not checked: imports with a computed path, imports of packages.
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
  /** The imported file of an upward or past-door finding. */
  readonly to?: string;
  readonly detail: string;
}

interface Edge {
  readonly from: string;
  readonly to: string;
  readonly line: number;
  readonly typeOnly: boolean;
}

const SOURCE_FILE = /\.([cm]?[jt]s|[jt]sx)$/;
/** Files that hold imports this script does not read. */
const UNREAD_FILE = /\.(d\.([\w-]+\.)?[cm]?ts|vue|svelte|astro|mdx)$/;
const LEFT_OUT_FOLDERS = new Set(["dist", "build", "coverage", "out"]);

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

/** A misspelt key would switch its rule off, so a key that nobody reads is an error. */
function onlyKeys(value: Record<string, unknown>, known: readonly string[], place: string): void {
  const unknown = Object.keys(value).filter((key) => !known.includes(key));
  if (unknown.length > 0)
    throw new InputError(
      `${place} has the unknown key "${unknown[0]}". Known: ${known.join(", ")}`,
    );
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
  onlyKeys(
    raw,
    ["$schema", "include", "ignore", "layers", "doors", "aliases", "allow"],
    "the configuration",
  );

  const include = stringList(raw["include"], "include", true);
  if (include.length === 0) throw new InputError(`"include" names no folder`);

  if (!Array.isArray(raw["layers"]) || raw["layers"].length === 0)
    throw new InputError(`"layers" must be a list with at least one layer`);
  const layers = raw["layers"].map((layer, index): LayerConfig => {
    if (!isRecord(layer) || typeof layer["name"] !== "string" || layer["name"] === "") {
      throw new InputError(`layer ${index + 1} needs a "name"`);
    }
    onlyKeys(layer, ["name", "paths"], `layer "${layer["name"]}"`);
    const paths = stringList(layer["paths"], `layers[${index}].paths`, true);
    if (paths.length === 0) throw new InputError(`layer "${layer["name"]}" names no path`);
    return { name: layer["name"], paths };
  });
  const names = layers.map((layer) => layer.name);
  if (new Set(names).size !== names.length) throw new InputError(`two layers have the same name`);
  const paths = layers.flatMap((layer) => layer.paths.map(cleanPath));
  const twice = paths.find((item, index) => paths.indexOf(item) !== index);
  if (twice !== undefined) throw new InputError(`the path ${twice} stands twice in "layers"`);

  const aliasesRaw = raw["aliases"] ?? {};
  if (!isRecord(aliasesRaw))
    throw new InputError(`"aliases" must map an import prefix to a folder`);
  const aliases: Record<string, string> = {};
  for (const [prefix, target] of Object.entries(aliasesRaw)) {
    if (typeof target !== "string" || prefix === "")
      throw new InputError(`"aliases" must map an import prefix to a folder`);
    if (!/^([^*]*\*, [^*]*\*|[^*]*, [^*]*)$/.test(`${prefix}, ${target}`))
      throw new InputError(`alias "${prefix}": a star stands at the end of both sides or of none`);
    aliases[prefix] = target;
  }

  const allowRaw = raw["allow"] ?? [];
  if (!Array.isArray(allowRaw)) throw new InputError(`"allow" must be a list`);
  const allow = allowRaw.map((entry, index): AllowEntry => {
    if (!isRecord(entry) || typeof entry["from"] !== "string" || typeof entry["to"] !== "string") {
      throw new InputError(`allow entry ${index + 1} needs "from" and "to"`);
    }
    onlyKeys(entry, ["from", "to", "reason", "owner", "until"], `allow entry ${index + 1}`);
    if (typeof entry["reason"] !== "string" || entry["reason"].trim().length < 10) {
      throw new InputError(
        `allow entry ${index + 1} (${entry["from"]} -> ${entry["to"]}) needs a "reason" a reviewer can test`,
      );
    }
    const until = entry["until"];
    if (until !== undefined && (typeof until !== "string" || !isDate(until))) {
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

const cleanPath = (path: string): string => path.replace(/^\.\//, "").replace(/\/+$/, "");

/** A day of the calendar as 2027-01-31. */
function isDate(text: string): boolean {
  const day = /^\d{4}-\d{2}-\d{2}$/.test(text) ? new Date(`${text}T00:00:00Z`) : undefined;
  return day !== undefined && !Number.isNaN(day.getTime()) && day.toISOString().startsWith(text);
}

/** A small glob: `**` crosses folders, `*` stays inside one name. It also matches everything below the path, unless `folderOnly` is set. */
function globToRegExp(pattern: string, folderOnly = false): RegExp {
  const clean = cleanPath(pattern);
  let source = "";
  for (let index = 0; index < clean.length; index += 1) {
    const char = clean.charAt(index);
    if (char === "*" && clean[index + 1] === "*") {
      const folders = clean[index + 2] === "/";
      source += folders ? "(?:.*/)?" : ".*";
      index += folders ? 2 : 1;
    } else if (char === "*") source += "[^/]*";
    else source += char.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(folderOnly ? `^${source}$` : `^${source}(?:/.*)?$`);
}

const isRead = (name: string): boolean => SOURCE_FILE.test(name) && !UNREAD_FILE.test(name);

/** Every file below a folder. A folder that is left out is one entry with a slash at its end. */
function walk(dir: string, into: string[], above: readonly string[] = []): void {
  const real = realpathSync(dir);
  if (above.includes(real)) return; // a link back to a folder above
  for (const name of readdirSync(dir).toSorted()) {
    const path = join(dir, name);
    const stat = statSync(path, { throwIfNoEntry: false });
    if (name === "node_modules" || (name.startsWith(".") && stat?.isDirectory() !== true)) continue;
    if (stat === undefined) throw new InputError(`${path} is a link that points nowhere`);
    if (!stat.isDirectory()) into.push(path);
    else if (name.startsWith(".") || LEFT_OUT_FOLDERS.has(name)) into.push(`${path}/`);
    else walk(path, into, [...above, real]);
  }
}

interface RawImport {
  readonly specifier: string;
  readonly line: number;
  readonly typeOnly: boolean;
}

/** What stands before a slash that starts a regular expression, or before `<` that opens a tag. */
const VALUE_FOLLOWS =
  /(^|[=(,:;!&|?{}[+\-*%<>~^]|(?<![\w$.])(return|typeof|case|do|else|in|of|void|delete|throw|await|yield|default))$/;

/**
 * Blanks comments, template text, regular expressions, the inside of quoted
 * strings and, with `jsx`, the text between tags. Offsets and lines stay.
 */
function blank(source: string, jsx: boolean): string {
  const gaps: (readonly [from: number, to: number])[] = [];
  /** Positions of a `<` that opens no tag, such as the type parameters of an arrow function. */
  const notTags = new Set<number>();
  /** The end of the code read so far. A string, template or tag stands in it as one quote. */
  let tail = "";
  let index = 0;

  const skipTo = (end: number): void => {
    gaps.push([index, end]);
    index = end;
  };
  const matchHere = (pattern: RegExp): RegExpExecArray | null => {
    pattern.lastIndex = index;
    return pattern.exec(source);
  };
  const comment = (): boolean => {
    const found = matchHere(/\/\/[^\n]*|\/\*[^]*?(?:\*\/|$)/y);
    if (found === null) return false;
    skipTo(index + found[0].length);
    tail += " ";
    return true;
  };
  const quoted = (): void => {
    const quote = source.charAt(index);
    let end = index + 1;
    while (end < source.length && source[end] !== quote && source[end] !== "\n")
      end += source[end] === "\\" ? 2 : 1;
    index += 1;
    skipTo(Math.min(end, source.length));
    if (source[index] === quote) index += 1;
    tail = '"';
  };
  /** The code between `{` or `${` and its `}`. False when the text ends first. */
  const braces = (): boolean => {
    index = source.indexOf("{", index) + 1;
    tail = "{";
    code();
    index += 1;
    return index <= source.length;
  };
  const template = (): void => {
    index += 1;
    while (index < source.length) {
      let end = index;
      while (end < source.length && source[end] !== "`" && !source.startsWith("${", end))
        end += source[end] === "\\" ? 2 : 1;
      skipTo(Math.min(end, source.length));
      if (source[index] !== "$") break;
      braces();
    }
    index += 1;
    tail = '"';
  };
  /** Reads an element with all it holds. False, with nothing read, when `<` opens no tag. */
  const element = (): boolean => {
    const [start, before, marks] = [index, tail, gaps.length];
    const readTag = (): boolean => {
      const open = matchHere(/<\s*([\w$.:-]*)/y);
      if (open === null || notTags.has(start)) return false;
      index += open[0].length;
      while (source[index] !== ">") {
        if (comment()) continue;
        const attribute = matchHere(/"[^"]*"|'[^']*'/y);
        if (attribute !== null) skipTo(index + attribute[0].length);
        else if (source[index] === "{") {
          if (!braces()) return false;
        } else if (source.startsWith("/>", index)) {
          index += 2;
          return true;
        } else {
          // A name, or the type arguments of a component.
          const plain = matchHere(
            /[\p{ID_Continue}$\s=.:-]+|<[^<>()=;]*(?:<[^<>()=;]*>[^<>()=;]*)*>/uy,
          );
          if (plain === null) return false;
          index += plain[0].length;
        }
      }
      index += 1;
      for (;;) {
        const end = source.slice(index).search(/[<{]/);
        if (end < 0) return false;
        skipTo(index + end);
        const close = matchHere(/<\s*\/\s*([\w$.:-]*)\s*>/y);
        if (close !== null) {
          index += close[0].length;
          return close[1] === open[1];
        }
        if (!(source[index] === "{" ? braces() : element())) return false;
      }
    };
    if (readTag()) {
      tail = '"';
      return true;
    }
    notTags.add(start);
    [index, tail] = [start, before];
    gaps.length = marks;
    return false;
  };
  /** Reads code up to the `}` that closes it, or to the end. */
  const code = (): void => {
    /** For each open bracket: whether it holds the condition of a statement. */
    const conditions: boolean[] = [];
    let afterCondition = false;
    let depth = 0;
    const valueFollows = (): boolean => {
      const last = tail.trimEnd();
      if (last.endsWith(")")) return afterCondition;
      return !/(\+\+|--|[\w$)\]"]!)$/.test(last) && VALUE_FOLLOWS.test(last);
    };
    while (index < source.length) {
      const char = source.charAt(index);
      if (char === '"' || char === "'") quoted();
      else if (char === "`") template();
      else if (char === "/" && comment()) continue;
      else if (char === "<" && jsx && valueFollows() && element()) continue;
      else {
        const regex =
          char === "/" && valueFollows()
            ? matchHere(/\/(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\[\n])+\//y)
            : null;
        if (regex !== null) {
          skipTo(index + regex[0].length);
          tail = '"';
          continue;
        }
        if (char === "(")
          conditions.push(/(?<![\w$.])(if|while|for|for await|with)\s*$/.test(tail));
        else if (char === ")") afterCondition = conditions.pop() ?? false;
        else if (char === "{") depth += 1;
        else if (char === "}") {
          if (depth === 0) return;
          depth -= 1;
        }
        if (!/\s/.test(char)) tail = (tail + char).slice(-16);
        else if (!tail.endsWith(" ")) tail += " ";
        index += 1;
      }
    }
  };
  while (index < source.length) {
    code();
    tail = "}";
    index += 1; // a brace that nothing opened
  }

  let out = "";
  let at = 0;
  for (const [from, to] of gaps) {
    out += source.slice(at, from) + source.slice(from, to).replace(/[^\n]/g, " ");
    at = to;
  }
  return out + source.slice(at);
}

/** In the blanked text a quoted string is a pair of quotes around spaces; the real text is read from the source. */
const IMPORT_SHAPES: readonly RegExp[] = [
  // The clause ends at the next statement; a name in it may be a string.
  /(?<![\w$]|(?<!\.\.)\.)(import|export)\b(\s+type\b)?(?:(?!\b(?:import|export)\b)[^;'"`=(]|"[^"]*"|'[^']*')*?\bfrom\s*(["'])( *)\3/g,
  /(?<![\w$]|(?<!\.\.)\.)(import)()\s*(["'])( *)\3/g,
  /(?<![\w$]|(?<!\.\.)\.)(import|require)()\s*\(\s*(["'`])( *)\3\s*[,)]/g,
];

function importsOf(source: string, jsx: boolean): RawImport[] {
  const code = blank(source, jsx);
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

/** The path an import that is not relative stands for, or undefined when no alias covers it. */
function viaAlias(
  root: string,
  specifier: string,
  aliases: Readonly<Record<string, string>>,
): string | undefined {
  const covers = (alias: string): boolean =>
    /[*/]$|^#$/.test(alias)
      ? specifier === alias.replace(/\/$/, "") || specifier.startsWith(alias.replace(/\*$/, ""))
      : specifier === alias || specifier.startsWith(`${alias}/`);
  const [found] = Object.entries(aliases)
    .filter(([alias]) => covers(alias))
    .toSorted(([a], [b]) => b.length - a.length);
  if (found === undefined) return undefined;
  const rest = specifier.slice(found[0].replace(/\*$/, "").length).replace(/^\/+/, "");
  // `src/*` and `src/` name a folder, `src/part-*` the start of a name.
  const target = found[1].replace(/\*$/, "");
  return found[1].endsWith("*") ? resolve(root, `${target}${rest}`) : resolve(root, target, rest);
}

const EXTENSIONS = [".ts", ".tsx", ".d.ts", ".js", ".jsx", ".mjs", ".cjs", ".json"];
/** The file an import of `path` reads, by the rules of the compiler and of bundlers, or undefined. */
function fileAt(path: string): string | undefined {
  const plain = path.replace(/\?.*$/s, ""); // `./icon.svg?raw` is a query of a bundler
  const written = /^(.*)\.([cm]?)js(x?)$/s.exec(plain);
  const typed =
    written === null
      ? []
      : ["ts", ...(written[2] === "" ? ["tsx"] : [])].flatMap((end) => [
          `${written[1]}.${written[2]}${end}`,
          `${written[1]}.d.${written[2]}ts`,
        ]);
  return [
    path,
    ...typed,
    plain,
    ...EXTENSIONS.map((extension) => `${plain}${extension}`),
    ...EXTENSIONS.map((extension) => join(plain, `index${extension}`)),
    join(plain, "package.json"),
  ].find((candidate) => statSync(candidate, { throwIfNoEntry: false })?.isFile() === true);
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
  const present: string[] = [];
  for (const folder of config.include) {
    const path = resolve(root, folder);
    if (!existsSync(path)) throw new InputError(`"include" names ${folder}, which does not exist`);
    if (statSync(path).isDirectory()) walk(path, present);
    else present.push(path);
  }
  const ignore = config.ignore.map((pattern) => ({ pattern, test: globToRegExp(pattern) }));
  // A folder that is left out ends with a slash.
  const names = [...new Set(present)].map((path) => ({
    path,
    name: `${shown(path)}${path.endsWith("/") ? "/" : ""}`,
  }));
  const kept = names.filter(({ name }) => !ignore.some(({ test }) => test.test(name)));
  const scanned = kept
    .filter(({ name }) => isRead(name))
    .map(({ path }) => path)
    .toSorted();
  const unread = kept
    .map(({ name }) => name)
    .filter((name) => name.endsWith("/") || UNREAD_FILE.test(name))
    // A folder left out by one entry of "include" may be named by another.
    .filter((name) => !scanned.some((file) => shown(file).startsWith(name)))
    .toSorted();
  // An ignore pattern that leaves out nothing is a stale exception, like an unused allow entry.
  const staleIgnores = ignore.filter(({ test }) => !names.some(({ name }) => test.test(name)));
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
  const folders = new Set<string>();
  for (const file of scanned)
    for (let path = dirname(shown(file)); path !== "."; path = dirname(path)) {
      if (folders.has(path) || dirname(path) === path) break;
      folders.add(path);
    }
  for (const [index, pattern] of doorPatterns.entries())
    if (![...folders].some((folder) => pattern.test(folder)))
      throw new InputError(`"doors" names ${config.doors[index]}, which matches no scanned folder`);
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

  /** The imports that no alias covers, by their prefix: one line of the configuration repairs them all. */
  const uncovered = new Map<
    string,
    { file: string; line: number; specifier: string; count: number }
  >();
  for (const file of scanned) {
    if (layerOf(file) === undefined) {
      findings.push({
        kind: "unassigned",
        file: shown(file),
        detail: "belongs to no layer. Add its folder to a layer in the configuration",
      });
    }
    const jsx = !/\.[cm]?ts$/.test(file);
    for (const { specifier, line, typeOnly } of importsOf(readFileSync(file, "utf8"), jsx)) {
      const path = specifier.startsWith(".")
        ? resolve(dirname(file), specifier)
        : viaAlias(root, specifier, config.aliases);
      // No package can have such a name, so it is a part of the project.
      if (path === undefined && !/^(#|[@~]\/)/.test(specifier)) continue;
      const to = path === undefined ? undefined : fileAt(path);
      if (to !== undefined) edges.push({ from: file, to, line, typeOnly });
      else if (path === undefined) {
        const prefix = specifier.replace(/(?<=\/).*/s, "");
        const first = uncovered.get(prefix) ?? { file: shown(file), line, specifier, count: 0 };
        uncovered.set(prefix, { ...first, count: first.count + 1 });
      } else
        findings.push({
          kind: "unresolved",
          file: shown(file),
          line,
          detail: `"${specifier}" points at no file`,
        });
    }
  }
  for (const [prefix, { file, line, specifier, count }] of uncovered)
    findings.push({
      kind: "unresolved",
      file,
      line,
      detail: `"${specifier}" is covered by no alias. Add its prefix and folder to "aliases"${count === 1 ? "" : ` (${count} imports begin with "${prefix}")`}`,
    });
  // An import of code in no layer has no verdict. A scanned file in no layer is a finding of its own.
  const unjudged = edges.filter(
    ({ to }) => SOURCE_FILE.test(to) && !scannedSet.has(to) && layerOf(to) === undefined,
  ).length;

  for (const edge of edges) {
    const from = layerOf(edge.from);
    const to = layerOf(edge.to);
    if (from !== undefined && to !== undefined && to > from) {
      findings.push({
        kind: "upward",
        file: shown(edge.from),
        line: edge.line,
        to: shown(edge.to),
        detail: `${config.layers[from]?.name} imports ${shown(edge.to)} of the higher layer ${config.layers[to]?.name}${edge.typeOnly ? " (type-only, still an edge)" : ""}`,
      });
    }
    const targetModule = moduleOf(edge.to);
    if (
      targetModule !== undefined &&
      moduleOf(edge.from) !== targetModule &&
      !/^index\.(d\.)?([cm]?[jt]s|[jt]sx)$/.test(shown(edge.to).slice(targetModule.length + 1))
    ) {
      findings.push({
        kind: "past-door",
        file: shown(edge.from),
        line: edge.line,
        to: shown(edge.to),
        detail: `imports ${shown(edge.to)} from inside the module ${targetModule}. Import from its index`,
      });
    }
  }

  // The allow list removes matching findings. An entry that removes nothing, or that expired, is a finding.
  const today = new Date().toISOString().slice(0, 10);
  const used = new Set<number>();
  const allowPatterns = config.allow.map((entry) => ({
    from: globToRegExp(entry.from),
    to: globToRegExp(entry.to),
  }));
  const allowedBy = (from: string, to: string): number =>
    allowPatterns.findIndex((entry) => entry.from.test(from) && entry.to.test(to));
  const reported = findings.filter(({ file, to }) => {
    const index = to === undefined ? -1 : allowedBy(file, to);
    if (index >= 0) used.add(index);
    return index < 0;
  });

  const ringsOf = (list: readonly Edge[]): string[][] => {
    const graph = new Map<string, string[]>(scanned.map((file) => [file, []]));
    for (const { from, to } of list)
      if (from !== to && scannedSet.has(to)) graph.get(from)?.push(to);
    return cycles(graph);
  };
  // An allowed import is taken out of the ring it closes.
  const ringOf = new Map(ringsOf(edges).flatMap((ring) => ring.map((file) => [file, ring])));
  const open = edges.filter(({ from, to }) => {
    const index = allowedBy(shown(from), shown(to));
    if (index >= 0 && from !== to && ringOf.has(from) && ringOf.get(from) === ringOf.get(to))
      used.add(index);
    return index < 0;
  });
  for (const ring of ringsOf(open)) {
    reported.push({
      kind: "cycle",
      file: shown(ring[0] ?? ""),
      detail: `import each other: ${ring.map(shown).join(", ")}`,
    });
  }
  for (const { pattern } of staleIgnores) {
    reported.push({
      kind: "stale-ignore",
      file: shown(configFile),
      detail: `${pattern} matches no file under "include" any more. Remove the pattern`,
    });
  }
  for (const [index, entry] of config.allow.entries()) {
    const label = `${entry.from} -> ${entry.to}`;
    if (!used.has(index))
      reported.push({
        kind: "stale-allow",
        file: shown(configFile),
        detail: `${label} matches no finding any more. Remove the entry`,
      });
    else if (entry.until !== undefined && entry.until < today) {
      reported.push({
        kind: "expired-allow",
        file: shown(configFile),
        detail: `${label} was allowed until ${entry.until}: ${entry.reason}`,
      });
    }
  }

  const summary = {
    files: scanned.length,
    imports: edges.filter(({ to }) => scannedSet.has(to)).length,
    layers: config.layers.map((layer) => layer.name),
    allowed: used.size,
    unread,
    unjudged,
  };
  if (json) console.log(JSON.stringify({ ...summary, findings: reported }, null, 2));
  else {
    console.log(
      `${summary.files} file(s), ${summary.imports} import(s) between them, layers from the lowest: ${summary.layers.join(" < ")}`,
    );
    if (used.size > 0) console.log(`${used.size} allowed exception(s) in use`);
    for (const finding of reported) {
      console.log(
        `${finding.kind.toUpperCase().padEnd(13)} ${finding.file}${finding.line === undefined ? "" : `:${finding.line}`}  ${finding.detail}`,
      );
    }
    if (unread.length > 0)
      console.log(
        `not read: ${unread.slice(0, 5).join(", ")}${unread.length > 5 ? ` and ${unread.length - 5} more, see --json` : ""}`,
      );
    if (unjudged > 0) console.log(`not judged: ${unjudged} import(s) of a file in no layer`);
    const pass = unread.length + unjudged === 0 ? "ok: no finding" : "ok: no finding in the rest";
    console.log(reported.length === 0 ? pass : `${reported.length} finding(s)`);
  }
  return reported.length === 0 ? 0 : 1;
}

try {
  process.exit(main());
} catch (error) {
  // A file that cannot be read ends here too: exit 1 is for findings only.
  const message = error instanceof Error ? error.message : String(error);
  console.error(`input error: ${message}${error instanceof InputError ? `\n\n${USAGE}` : ""}`);
  if (process.argv.includes("--json"))
    console.log(JSON.stringify({ error: message, findings: [] }));
  process.exit(2);
}
