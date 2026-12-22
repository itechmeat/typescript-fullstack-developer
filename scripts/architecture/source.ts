/**
 * What the scripts of the topic architecture share: reading
 * `architecture.json`, listing source files, and reading imports and
 * declarations from the text of a file. Not a program of its own.
 *
 * Text that is not code (comments, strings, template text, regular
 * expressions) never counts as an import or a declaration.
 *
 * Needs only Bun. It reads files and changes nothing.
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

/** A wrong input: the script prints the message and its usage, and exits 2. */
export class InputError extends Error {}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Reads JSON, also with comments and trailing commas. */
export function readJson(path: string): Record<string, unknown> {
  if (!existsSync(path)) throw new InputError(`${path} does not exist`);
  let value: unknown;
  try {
    value = Bun.JSONC.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new InputError(
      `${path} cannot be read: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (!isRecord(value)) throw new InputError(`${path} must hold an object`);
  return value;
}

// --- architecture.json --------------------------------------------------------

export interface PackageRule {
  readonly name: string;
  /** The folder of the package, from the root. */
  readonly path: string;
  readonly kind: "app" | "shared";
  /** The workspace packages it may use. */
  readonly uses: readonly string[];
  /** The closed list of outside packages, when the rule has one. */
  readonly external: readonly string[] | undefined;
}

export interface SliceRule {
  readonly root: string;
  /** Slice name to the slices it may use. */
  readonly uses: ReadonlyMap<string, readonly string[]>;
}

interface Allowed {
  readonly name: string;
  readonly reason: string;
}

/** An entry point under src/ that a developer starts and a production install never does. */
export interface DevelopmentProgram {
  /** The file, from the root. */
  readonly path: string;
  readonly reason: string;
}

export interface Architecture {
  readonly packages: readonly PackageRule[];
  readonly slices: readonly SliceRule[];
  readonly decisions: string | undefined;
  readonly gate: string;
  readonly allowedDuplicates: readonly Allowed[];
  readonly developmentPrograms: readonly DevelopmentProgram[];
}

const KEYS = new Set([
  "$schema",
  "packages",
  "slices",
  "decisions",
  "gate",
  "duplicates",
  "developmentPrograms",
]);
const REASON_MIN = 10;

function strings(value: unknown, where: string): readonly string[] {
  if (!Array.isArray(value)) throw new InputError(`${where} must be a list of names`);
  return value.map((item: unknown) => {
    if (typeof item !== "string" || item === "")
      throw new InputError(`${where} must be a list of names`);
    return item;
  });
}

function text(value: unknown, where: string): string {
  if (typeof value !== "string" || value === "")
    throw new InputError(`${where} must be a text that is not empty`);
  return value;
}

function onlyKeys(value: Record<string, unknown>, keys: ReadonlySet<string>, where: string): void {
  const unknown = Object.keys(value).find((key) => !keys.has(key));
  if (unknown !== undefined) throw new InputError(`${where} has the unknown key "${unknown}"`);
}

const PACKAGE_KEYS = new Set(["path", "kind", "uses", "external"]);

function packageRule(name: string, raw: unknown): PackageRule {
  const where = `packages["${name}"]`;
  if (!isRecord(raw)) throw new InputError(`${where} must be an object`);
  onlyKeys(raw, PACKAGE_KEYS, where);
  const { kind, external } = raw;
  if (kind !== "app" && kind !== "shared")
    throw new InputError(`${where}.kind must be "app" or "shared"`);
  return {
    name,
    path: text(raw["path"], `${where}.path`).replace(/\/+$/, ""),
    kind,
    uses: strings(raw["uses"], `${where}.uses`),
    external: external === undefined ? undefined : strings(external, `${where}.external`),
  };
}

function sliceRule(raw: unknown, index: number): SliceRule {
  const where = `slices[${index}]`;
  if (!isRecord(raw) || !isRecord(raw["uses"]))
    throw new InputError(`${where} needs "root" and "uses"`);
  onlyKeys(raw, new Set(["root", "uses"]), where);
  const uses = Object.entries(raw["uses"]).map(
    ([slice, list]) => [slice, strings(list, `${where}.uses["${slice}"]`)] as const,
  );
  return {
    root: text(raw["root"], `${where}.root`).replace(/\/+$/, ""),
    uses: new Map(uses),
  };
}

function reasonOf(entry: Record<string, unknown>, where: string): string {
  const reason = text(entry["reason"], `${where}.reason`);
  if (reason.trim().length < REASON_MIN)
    throw new InputError(`${where}.reason must be a sentence that a reviewer can test`);
  return reason;
}

function allowed(raw: unknown): readonly Allowed[] {
  if (raw === undefined) return [];
  if (!isRecord(raw) || !Array.isArray(raw["allow"]))
    throw new InputError(`duplicates needs a list "allow"`);
  return raw["allow"].map((entry: unknown, index) => {
    const where = `duplicates.allow[${index}]`;
    if (!isRecord(entry)) throw new InputError(`${where} must be an object`);
    return { name: text(entry["name"], `${where}.name`), reason: reasonOf(entry, where) };
  });
}

function developmentPrograms(raw: unknown): readonly DevelopmentProgram[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) throw new InputError("developmentPrograms must be a list");
  return raw.map((entry: unknown, index) => {
    const where = `developmentPrograms[${index}]`;
    if (!isRecord(entry)) throw new InputError(`${where} must be an object`);
    onlyKeys(entry, new Set(["path", "reason"]), where);
    return { path: text(entry["path"], `${where}.path`), reason: reasonOf(entry, where) };
  });
}

/** Reads and checks `architecture.json`. An unknown key is an error: a misspelt rule must not pass as no rule. */
export function readArchitecture(root: string): Architecture {
  const raw = readJson(join(root, "architecture.json"));
  onlyKeys(raw, KEYS, "architecture.json");
  if (!isRecord(raw["packages"]) || Object.keys(raw["packages"]).length === 0)
    throw new InputError(`architecture.json names no package under "packages"`);
  const slices = raw["slices"] ?? [];
  if (!Array.isArray(slices)) throw new InputError(`"slices" must be a list`);
  return {
    packages: Object.entries(raw["packages"]).map(([name, rule]) => packageRule(name, rule)),
    slices: slices.map((rule: unknown, index) => sliceRule(rule, index)),
    decisions: raw["decisions"] === undefined ? undefined : text(raw["decisions"], "decisions"),
    gate: raw["gate"] === undefined ? "verify" : text(raw["gate"], "gate"),
    allowedDuplicates: allowed(raw["duplicates"]),
    developmentPrograms: developmentPrograms(raw["developmentPrograms"]),
  };
}

// --- files --------------------------------------------------------------------

const SOURCE_FILE = /\.[cm]?tsx?$/;
const DECLARATION_FILE = /\.d\.([\w-]+\.)?[cm]?ts$/;
const GENERATED_FILE = /\.gen\.[cm]?tsx?$/;
const LEFT_OUT_FOLDERS = new Set(["node_modules", "dist", "build", "coverage", "out"]);

/** The TypeScript files under a folder, without declarations, generated files and build output. */
export function sourceFiles(folder: string): string[] {
  return readdirSync(folder)
    .toSorted()
    .flatMap((name) => {
      const path = join(folder, name);
      if (name.startsWith(".") || LEFT_OUT_FOLDERS.has(name)) return [];
      if (statSync(path).isDirectory()) return sourceFiles(path);
      const isSource =
        SOURCE_FILE.test(name) && !DECLARATION_FILE.test(name) && !GENERATED_FILE.test(name);
      return isSource ? [path] : [];
    });
}

/** A test, a type test, or a helper in a folder named test, tests or e2e. */
export const isTestFile = (path: string): boolean =>
  /\.(test|spec|test-d|journey)\.[cm]?tsx?$/.test(path) || /(^|\/)(tests?|e2e)\//.test(path);

export const shownFrom =
  (root: string) =>
  (path: string): string =>
    relative(root, path).split("\\").join("/");

/** The file a path without a package name points at, or null when there is none. */
export function resolveFile(fromFile: string, specifier: string): string | null {
  const base = resolve(dirname(fromFile), specifier);
  const candidates = [
    base,
    base.replace(/\.([cm]?)js(x?)$/, ".$1ts$2"),
    `${base}.ts`,
    `${base}.tsx`,
    join(base, "index.ts"),
    join(base, "index.tsx"),
  ];
  return candidates.find((path) => existsSync(path) && statSync(path).isFile()) ?? null;
}

// --- imports ------------------------------------------------------------------

export interface RawImport {
  readonly specifier: string;
  readonly line: number;
  readonly typeOnly: boolean;
}

const spaces = (part: string): string => part.replace(/[^\n]/g, " ");

/**
 * Blanks comments, template text and regular expressions, and the inside of
 * quoted strings. Offsets and lines stay. With `keepText` only the comments
 * are blanked.
 */
export function blank(source: string, keepText = false): string {
  const kept = keepText ? (part: string): string => part : spaces;
  let out = "";
  let index = 0;
  const templates: number[] = [];
  const templateText = (): void => {
    let end = index;
    while (end < source.length) {
      const char = source[end];
      if (char === "\\") end += 2;
      else if (char === "`") {
        out += `${kept(source.slice(index, end))}\``;
        index = end + 1;
        templates.pop();
        return;
      } else if (char === "$" && source[end + 1] === "{") {
        out += `${kept(source.slice(index, end))}\${`;
        index = end + 2;
        templates[templates.length - 1] = 0;
        return;
      } else end += 1;
    }
    out += kept(source.slice(index));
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
      out += char + kept(source.slice(index + 1, end)) + (source[end] === char ? char : "");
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
      out += kept(source.slice(index, end + 1));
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

/** Every import with a literal path: static, side effect, re-export, dynamic and `require`. */
export function importsOf(source: string): RawImport[] {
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

/** One finding of a check. Programs switch on `kind`, people read `detail`. */
export interface Finding {
  readonly kind: string;
  readonly file: string;
  readonly line?: number;
  readonly detail: string;
}

export function printFindings(findings: readonly Finding[]): void {
  for (const { kind, file, line, detail } of findings)
    console.log(`${kind.padEnd(20)} ${file}${line === undefined ? "" : `:${line}`}  ${detail}`);
}

/** Runs a script: `--help`, the exit code, and an input error with the usage on stderr. */
export function runScript(usage: string, main: (argv: readonly string[]) => number): never {
  const argv = process.argv.slice(2);
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(usage);
    process.exit(0);
  }
  try {
    process.exit(main(argv));
  } catch (error) {
    if (!(error instanceof InputError)) throw error;
    console.error(`input error: ${error.message}\n\n${usage}`);
    process.exit(2);
  }
}

/** Reads `--name value` and `--flag` arguments. An argument that is not named here is an input error. */
export function readArgs(
  argv: readonly string[],
  values: readonly string[],
  flags: readonly string[],
): {
  readonly value: (name: string) => string | undefined;
  readonly has: (flag: string) => boolean;
} {
  const found = new Map<string, string>();
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] ?? "";
    if (flags.includes(arg)) found.set(arg, "");
    else if (values.includes(arg)) {
      const next = argv[index + 1];
      if (next === undefined || next.startsWith("--")) throw new InputError(`${arg} needs a value`);
      found.set(arg, next);
      index += 1;
    } else throw new InputError(`unknown argument ${arg}`);
  }
  return { value: (name) => found.get(name), has: (flag) => found.has(flag) };
}

/** The project folder of `--root`, checked to exist. */
export function readRoot(value: string | undefined): string {
  const root = resolve(value ?? ".");
  if (!existsSync(root) || !statSync(root).isDirectory())
    throw new InputError(`${root} is not a folder`);
  return root;
}
