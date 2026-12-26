/**
 * What the scripts of the topic architecture share: reading
 * `architecture.json`, listing source files, reading imports from the text of
 * a file and finding the file they name. Not a program of its own.
 *
 * Text that is not code (comments, strings, template text, regular
 * expressions, text between JSX tags) never counts as an import or a declaration.
 * Not read: a computed path, `import.meta.glob`, an alias that only a bundler knows.
 *
 * Needs only Bun. It reads files and changes nothing.
 */

import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

/** A wrong input: the script prints the message and its usage, and exits 2. */
export class InputError extends Error {}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The rules that `--skip` names; one that is no rule, or all of them, is an input error. */
export function skippedRules(
  names: readonly string[],
  known: readonly string[],
): ReadonlySet<string> {
  const unknown = names.find((name) => !known.includes(name));
  if (unknown !== undefined)
    throw new InputError(`--skip ${unknown}: no such rule; the rules are ${known.join(", ")}`);
  if (known.every((name) => names.includes(name)))
    throw new InputError("--skip leaves every rule out: nothing would be checked");
  return new Set(names);
}

/** A rule that was left out is never silent. */
export function tellSkipped(script: string, skipped: ReadonlySet<string>): void {
  if (skipped.size > 0) console.error(`${script}: left out by --skip: ${[...skipped].join(", ")}`);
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

/** What the package manager reads about the workspace. */
export interface Workspace {
  /** The file that holds it. */
  readonly file: "package.json" | "pnpm-workspace.yaml";
  readonly patterns: readonly string[];
  /** By name; the catalog without a name is "". */
  readonly catalogs: ReadonlyMap<string, Record<string, unknown>>;
  /** The values of `overrides` and `resolutions`. */
  readonly overrides: readonly unknown[];
  /** pnpm takes a package of the workspace for a plain range too (`linkWorkspacePackages`). */
  readonly linksRanges: boolean;
}

/**
 * pnpm reads pnpm-workspace.yaml and not the `workspaces` of package.json. Beside a Bun
 * lockfile, or with another `packageManager`, that file is a leftover of a migration.
 */
function usesPnpm(root: string, manifest: Record<string, unknown>): boolean {
  const has = (name: string): boolean => existsSync(join(root, name));
  if (!has("pnpm-workspace.yaml")) return false;
  const { packageManager } = manifest;
  if (typeof packageManager === "string") return packageManager.startsWith("pnpm@");
  return has("pnpm-lock.yaml") || !(has("bun.lock") || has("bun.lockb"));
}

function readYaml(path: string): Record<string, unknown> {
  try {
    const value: unknown = Bun.YAML.parse(readFileSync(path, "utf8"));
    if (value === null || value === undefined) return {};
    if (isRecord(value)) return value;
  } catch (error) {
    throw new InputError(`${path}: ${error instanceof Error ? error.message : String(error)}`);
  }
  throw new InputError(`${path} holds no settings`);
}

export function readWorkspace(root: string): Workspace {
  const manifest = readJson(join(root, "package.json"));
  const isPnpm = usesPnpm(root, manifest);
  const file = isPnpm ? "pnpm-workspace.yaml" : "package.json";
  const { workspaces, pnpm } = manifest;
  const settings = isPnpm ? readYaml(join(root, file)) : isRecord(workspaces) ? workspaces : {};
  const list = isPnpm || isRecord(workspaces) ? settings["packages"] : workspaces;
  const patterns = Array.isArray(list)
    ? list.filter((item): item is string => typeof item === "string")
    : [];
  if (patterns.length === 0)
    throw new InputError(
      isPnpm
        ? `${file} names no "packages"; pnpm does not read "workspaces" of package.json`
        : `package.json of the root names no "workspaces"`,
    );
  const catalogs = new Map<string, Record<string, unknown>>();
  for (const holder of isPnpm ? [settings] : [manifest, settings]) {
    const named = isRecord(holder["catalogs"]) ? holder["catalogs"] : {};
    for (const [name, entries] of [["", holder["catalog"]] as const, ...Object.entries(named)]) {
      const key = name === "default" ? "" : name;
      if (isRecord(entries)) catalogs.set(key, { ...catalogs.get(key), ...entries });
    }
  }
  const holders = [manifest, ...(isPnpm ? [settings, isRecord(pnpm) ? pnpm : {}] : [])];
  return {
    file,
    patterns,
    catalogs,
    overrides: holders.flatMap((holder) => [holder["overrides"], holder["resolutions"]]),
    linksRanges:
      isPnpm &&
      (settings["linkWorkspacePackages"] === true || settings["linkWorkspacePackages"] === "deep"),
  };
}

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

const SOURCE_FILE = /\.[cm]?[jt]sx?$/;
const LEFT_OUT_FILE = /\.d\.([\w-]+\.)?[cm]?ts$|\.gen\.[cm]?[jt]sx?$|\.min\.[cm]?js$/;
/** Output and copied files, unless the folder stands under `src/` or a slice root. */
const LEFT_OUT_FOLDERS = new Set(["dist", "build", "coverage", "out", "public"]);

/**
 * The TypeScript and JavaScript files under a folder, without declarations,
 * generated files, build output, and a .js file beside its .ts source.
 */
export function sourceFiles(folder: string, isSource = false): string[] {
  return walk(folder, isSource, []);
}

function walk(folder: string, isSource: boolean, above: readonly string[]): string[] {
  const real = realpathSync(folder);
  if (above.includes(real)) return []; // a link to a folder that holds it
  const names = readdirSync(folder).toSorted();
  return names.flatMap((name) => {
    const path = join(folder, name);
    if (name.startsWith(".") || name === "node_modules") return [];
    if (!isSource && LEFT_OUT_FOLDERS.has(name)) return [];
    if (!existsSync(path)) {
      console.error(`not read: ${path} is a link to nothing`);
      return [];
    }
    if (statSync(path).isDirectory())
      return walk(path, isSource || name === "src", [...above, real]);
    if (!SOURCE_FILE.test(name) || LEFT_OUT_FILE.test(name)) return [];
    const typed = name.replace(/js(x?)$/, "ts");
    const isOutput = typed !== name && (names.includes(typed) || names.includes(`${typed}x`));
    return isOutput ? [] : [path];
  });
}

/** What a generator writes into the comment at the top of a file, or the name it gives the file. */
export const isGenerated = (path: string, source: string): boolean =>
  /\.gen\.[cm]?[jt]sx?$/.test(path) ||
  /@generated\b|\b[Aa]uto-?generated (?:file|by|code)\b|\bautomatically generated by\b|\bDO NOT (?:EDIT|MODIFY)\b/.test(
    /^(?:\s|\/\/[^\n]*|\/\*[^]*?\*\/)*/.exec(source)?.[0] ?? "",
  );

/** A test, a type test, or a helper in a folder named test, tests, e2e, __tests__ or __mocks__. */
export const isTestFile = (path: string): boolean =>
  /\.(test|spec|test-d|journey)\.[cm]?[jt]sx?$/.test(path) ||
  /(^|\/)(tests?|e2e|__tests__|__mocks__)\//.test(path);

export const shownFrom =
  (root: string) =>
  (path: string): string =>
    relative(root, path).split("\\").join("/");

const ENDINGS = [".ts", ".tsx", ".mts", ".cts", ".d.ts", ".js", ".jsx", ".mjs", ".cjs"] as const;

/** The file a path without a package name points at, or null when there is none. */
export function resolveFile(fromFile: string, specifier: string): string | null {
  const base = resolve(dirname(fromFile), specifier);
  const candidates = [
    base,
    base.replace(/\.([cm]?)js(x?)$/, ".$1ts$2"),
    base.replace(/\.js$/, ".tsx"),
    ...ENDINGS.map((ending) => `${base}${ending}`),
    ...ENDINGS.map((ending) => join(base, `index${ending}`)),
  ];
  return candidates.find((path) => existsSync(path) && statSync(path).isFile()) ?? null;
}

// --- aliases ------------------------------------------------------------------

/** `#app/*` and the paths it stands for. Without a star in the name `after` is undefined. */
interface Alias {
  readonly before: string;
  readonly after: string | undefined;
  readonly targets: readonly string[];
}

/** Every text in a value: a target, a list of targets, or an object of conditions. */
const textsIn = (value: unknown): string[] => {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(textsIn);
  return isRecord(value) ? Object.values(value).flatMap(textsIn) : [];
};

const aliasOf = (name: string, targets: readonly string[]): Alias => {
  const [before = "", after] = name.split("*");
  return { before, after, targets };
};

/** The nearest file of this name in the folder or above it. */
function nearest(folder: string, name: string): string | undefined {
  const path = join(folder, name);
  if (existsSync(path)) return path;
  return dirname(folder) === folder ? undefined : nearest(dirname(folder), name);
}

/** The `paths` and the `baseUrl` of a tsconfig, of what it extends, and of its references beside it. */
function tsconfigAliases(file: string, seen: Set<string>, configDir = dirname(file)): Alias[] {
  if (seen.has(file) || !existsSync(file)) return [];
  seen.add(file);
  const { compilerOptions, extends: parents, references } = readJson(file);
  const { paths, baseUrl } = isRecord(compilerOptions) ? compilerOptions : {};
  const folder = dirname(file);
  const base = resolve(folder, typeof baseUrl === "string" ? baseUrl : ".");
  const own = Object.entries(isRecord(paths) ? paths : {}).map(([name, targets]) =>
    aliasOf(
      name,
      textsIn(targets).map((path) => resolve(base, path.replace("${configDir}", configDir))),
    ),
  );
  if (typeof baseUrl === "string") own.push(aliasOf("*", [join(base, "*")]));
  const extended = textsIn(parents).flatMap((parent) => {
    const path = parent.startsWith(".")
      ? resolve(folder, parent)
      : nearest(folder, join("node_modules", parent));
    if (path === undefined) return [];
    return tsconfigAliases(path.endsWith(".json") ? path : `${path}.json`, seen, configDir);
  });
  const beside = (Array.isArray(references) ? references : []).flatMap((item: unknown) => {
    const path = isRecord(item) ? resolve(folder, textsIn(item["path"])[0] ?? ".") : "";
    return dirname(path) === folder && path.endsWith(".json") ? tsconfigAliases(path, seen) : [];
  });
  return [...(isRecord(paths) ? own : [...own, ...extended]), ...beside];
}

const aliasesByFolder = new Map<string, readonly Alias[]>();

/** The aliases a file can use, the longest name first. */
function aliasesOf(folder: string): readonly Alias[] {
  const known = aliasesByFolder.get(folder);
  if (known !== undefined) return known;
  const manifest = nearest(folder, "package.json");
  const imports = manifest === undefined ? undefined : readJson(manifest)["imports"];
  const config = nearest(folder, "tsconfig.json") ?? nearest(folder, "jsconfig.json");
  const aliases = [
    ...Object.entries(isRecord(imports) ? imports : {}).map(([name, target]) =>
      aliasOf(
        name,
        textsIn(target)
          .filter((path) => path.startsWith("./"))
          .map((path) => join(dirname(manifest ?? ""), path)),
      ),
    ),
    ...(config === undefined ? [] : tsconfigAliases(config, new Set())),
  ].toSorted((a, b) => b.before.length - a.before.length);
  aliasesByFolder.set(folder, aliases);
  return aliases;
}

/**
 * The file an import names, by a relative path or by an alias of `imports` in
 * package.json or `paths` in tsconfig.json. Null: a path or an alias that leads
 * to no file. Undefined: a package.
 */
export function localFile(fromFile: string, specifier: string): string | null | undefined {
  if (specifier.startsWith(".")) return resolveFile(fromFile, specifier);
  let isAlias = /^(#|~|@\/)/.test(specifier);
  for (const { before, after, targets } of aliasesOf(dirname(fromFile))) {
    const isMatch =
      after === undefined
        ? specifier === before
        : specifier.startsWith(before) && specifier.endsWith(after);
    if (!isMatch) continue;
    if (targets.length === 0) return undefined; // it stands for a package
    const rest = specifier.slice(before.length, specifier.length - (after ?? "").length);
    for (const target of targets) {
      const found = resolveFile(
        fromFile,
        target.replaceAll("*", () => rest),
      );
      if (found !== null) return found;
    }
    isAlias ||= before !== "";
  }
  return isAlias ? null : undefined;
}

// --- text ---------------------------------------------------------------------

const isJsxFile = (path: string): boolean => /\.([jt]sx|[cm]?js)$/.test(path);

/** A slash or a `<` after one of these begins a regular expression or a tag; after a value it is an operator. */
const BEFORE_VALUE =
  /(^|[=(,:;&|?{}[*%<>~^]|(?<!\+)\+|(?<!-)-|(?<![\w$)\]])!|(?<![\w$.])(return|typeof|case|in|of|throw|await|yield|default|else|do|void|delete|new))$/;
const TAG_NAME = /<\s*([A-Za-z_$][\w$.:-]*)?/y;

/**
 * Blanks comments, template text, regular expressions, the text between JSX
 * tags and the inside of quoted strings. Offsets and lines stay. With `keepText`
 * only the comments are blanked. JSX is read only when `path` is a file that
 * can hold it: elsewhere `<T>` is a type.
 */
export function blank(source: string, keepText = false, path = ""): string {
  const isJsx = isJsxFile(path);
  const blanked: (readonly [from: number, to: number])[] = [];
  const noTags = new Set<number>();
  const parens: boolean[] = [];
  let at = 0;
  /** The last character that is code, and whether it closes the head of an `if` or a loop. */
  let last = -1;
  let isHead = false;

  const clear = (from: number, to: number): void => {
    if (!keepText) blanked.push([from, to]);
  };
  const wordBefore = (): string => source.slice(Math.max(0, last - 10), last + 1);
  const isValueNext = (): boolean => isHead || BEFORE_VALUE.test(wordBefore());
  const token = (end: number): void => {
    last = end - 1;
    at = end;
    isHead = false;
  };
  const comment = (): boolean => {
    const next = source[at + 1];
    const isHashbang = at === 0 && source.startsWith("#!");
    if (!isHashbang && (source[at] !== "/" || (next !== "/" && next !== "*"))) return false;
    const close = next === "*" ? source.indexOf("*/", at + 2) : source.indexOf("\n", at);
    const end = close < 0 ? source.length : next === "*" ? close + 2 : close;
    blanked.push([at, end]);
    at = end;
    return true;
  };
  /** A quoted string. In code it ends with the line at the latest, in a tag only at its quote. */
  const quoted = (isAttribute: boolean): void => {
    const quote = source[at];
    const stop = isAttribute ? "" : "\n";
    let end = at + 1;
    while (end < source.length && source[end] !== quote && source[end] !== stop)
      end += source[end] === "\\" && !isAttribute ? 2 : 1;
    clear(at + 1, Math.min(end, source.length));
    token(source[end] === quote ? end + 1 : end);
  };
  const template = (): void => {
    let start = at + 1;
    for (let end = start; end < source.length; end += 1) {
      if (source[end] === "\\") end += 1;
      else if (source[end] === "`") {
        clear(start, end);
        token(end + 1);
        return;
      } else if (source[end] === "$" && source[end + 1] === "{") {
        clear(start, end);
        token(end + 2);
        code(true);
        start = at;
        end = at - 1;
      }
    }
    clear(start, source.length);
    at = source.length;
  };
  const regularExpression = (): boolean => {
    let isClass = false;
    for (let end = at + 1; end < source.length && source[end] !== "\n"; end += 1) {
      const char = source[end];
      if (char === "\\") end += 1;
      else if (char === "[") isClass = true;
      else if (char === "]") isClass = false;
      else if (char === "/" && !isClass) {
        clear(at, end + 1);
        token(end + 1);
        return true;
      }
    }
    return false;
  };
  /** Reads a JSX element with its children. False, with everything as before: it is none. */
  const element = (): boolean => {
    const before = { at, last, isHead, blanked: blanked.length, parens: parens.length };
    if (!noTags.has(at) && tag()) return true;
    noTags.add(before.at);
    ({ at, last, isHead } = before);
    blanked.length = before.blanked;
    parens.length = before.parens;
    return false;
  };
  /** Steps over the `<Option>` of `<Select<Option> ...>`. */
  const typeArguments = (): void => {
    let depth = 0;
    do {
      if (source[at] === "<") depth += 1;
      else if (source[at] === ">" && source[at - 1] !== "=") depth -= 1;
      at += 1;
    } while (depth > 0 && at < source.length);
  };
  const tag = (): boolean => {
    TAG_NAME.lastIndex = at;
    const [opening = "", name = ""] = TAG_NAME.exec(source) ?? [];
    token(at + opening.length);
    // `<T,>` and `<T extends X>` are the parameters of a generic function.
    if (opening === "" || /^\s*(,|=|extends\s)/.test(source.slice(at, at + 99))) return false;
    if (source[at] === "<") typeArguments();
    while (source[at] !== ">") {
      const char = source[at];
      if (char === undefined) return false;
      if (comment()) continue;
      if (char === "/" && source[at + 1] === ">") {
        token(at + 2);
        return true;
      }
      if (char === '"' || char === "'") quoted(true);
      else if (char === "{") {
        token(at + 1);
        code(true);
      } else if (char === "<") {
        if (!element()) return false;
      } else if (/[\w$.:=\s-]/.test(char)) at += 1;
      else return false;
    }
    at += 1;
    for (;;) {
      const start = at;
      while (at < source.length && source[at] !== "<" && source[at] !== "{") at += 1;
      clear(start, at);
      if (at >= source.length) return false;
      if (source[at] === "{") {
        token(at + 1);
        code(true);
      } else if (/^<\s*\//.test(source.slice(at, at + 9))) {
        const close = source.indexOf(">", at);
        const closed = source.slice(at, close).replace(/^<\s*\//, "");
        token(close + 1);
        return close > 0 && closed.trim() === name;
      } else if (!element()) return false;
    }
  };
  /** Reads code to the end, or up to the `}` that closes the part of a template or a tag. */
  const code = (isPart: boolean): void => {
    let depth = 0;
    while (at < source.length) {
      const char = source.charAt(at);
      if (/\s/.test(char)) at += 1;
      else if (comment()) continue;
      else if (char === '"' || char === "'") quoted(false);
      else if (char === "`") template();
      else if (char === "/" && isValueNext() && regularExpression()) continue;
      else if (char === "<" && isJsx && isValueNext() && element()) continue;
      else {
        if (char === "(")
          parens.push(/(?<![\w$.])(if|while|for|for\s+await|with)$/.test(wordBefore()));
        const head = char === ")" && parens.pop() === true;
        token(at + 1);
        isHead = head;
        if (char === "{") depth += 1;
        else if (char === "}") {
          if (depth === 0 && isPart) return;
          depth -= 1;
        }
      }
    }
  };
  code(false);
  let out = "";
  let copied = 0;
  for (const [from, to] of blanked) {
    out += source.slice(copied, from) + source.slice(from, to).replace(/[^\n]/g, " ");
    copied = to;
  }
  return out + source.slice(copied);
}

// --- imports ------------------------------------------------------------------

export interface RawImport {
  /** Without a query such as `?raw`. */
  readonly specifier: string;
  readonly line: number;
  readonly typeOnly: boolean;
}

/** In the blanked text a quoted string is a pair of quotes around spaces; the real text is read from the source. */
const IMPORT_SHAPES: readonly RegExp[] = [
  /(?<![\w.$])(?:import|export)\b(?<type>\s+type\b(?!\s*(?:,|from\s*["'])))?(?:(?!\b(?:import|export)\b)[^;'"`=(){}]|\{[^{}]*\}|\bas\s*["'] *["'])*?\bfrom\s*(?<mark>["'])(?<path> *)\k<mark>/g,
  /(?<![\w.$])import\s*(?<mark>["'])(?<path> *)\k<mark>/g,
  /(?<![\w.$])(?:import|require)\s*\(\s*(?<mark>["'`])(?<path> *)\k<mark>\s*[,)]/g,
];
/** `import { type A, type B } from`: every name carries the modifier. */
const TYPE_NAMES = /^(import|export)\s*\{\s*(type\s+[\w$]+(\s+as\s+[\w$]+)?\s*,?\s*)+\}\s*from/;

/** Every import with a literal path: static, side effect, re-export, dynamic and `require`. */
export function importsOf(source: string, path = ""): RawImport[] {
  const code = blank(source, false, path);
  const found: RawImport[] = [];
  for (const shape of IMPORT_SHAPES) {
    for (const match of code.matchAll(shape)) {
      const [statement] = match;
      const { type, mark = "", path: quoted = "" } = match.groups ?? {};
      const start = match.index + statement.lastIndexOf(mark) - quoted.length;
      const [specifier = ""] = source.slice(start, start + quoted.length).split("?");
      if (specifier === "") continue;
      const end = match.index + statement.length;
      // `import("x").T` and `typeof import("x")` are types; a promise has these three names only.
      const isTypeQuery =
        statement.endsWith(")") &&
        (/\btypeof\s*$/.test(code.slice(Math.max(0, match.index - 20), match.index)) ||
          /^\s*\.\s*(?!then\b|catch\b|finally\b)[\w$]/.test(code.slice(end, end + 99)));
      const typeOnly = type !== undefined || TYPE_NAMES.test(statement) || isTypeQuery;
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

/** The last lines of a check: what it could not judge, and "ok" only for the rest. */
export function printResult(findings: readonly Finding[], notChecked: readonly string[]): void {
  for (const what of notChecked) console.log(`not checked: ${what}`);
  const rest = notChecked.length === 0 ? "" : `, ${notChecked.length} import(s) not checked`;
  console.log(
    `${findings.length === 0 ? "ok: no finding" : `${findings.length} finding(s)`}${rest}`,
  );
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
    // An error of the file system has a code: a folder that cannot be read, a file that cannot be written.
    if (!(error instanceof InputError) && !(error instanceof Error && "code" in error)) throw error;
    console.error(`input error: ${error.message}\n\n${usage}`);
    process.exit(2);
  }
}

/**
 * Reads `--name value` and `--flag` arguments. An argument that is not named here is an input
 * error, except one folder where `--root` is named: it means the same as `--root <folder>`.
 */
export function readArgs(
  argv: readonly string[],
  values: readonly string[],
  flags: readonly string[],
): {
  readonly value: (name: string) => string | undefined;
  readonly has: (flag: string) => boolean;
} {
  const found = new Map<string, string>();
  const folders: string[] = [];
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] ?? "";
    if (flags.includes(arg)) found.set(arg, "");
    else if (values.includes(arg)) {
      const next = argv[index + 1];
      if (next === undefined || next.startsWith("--")) throw new InputError(`${arg} needs a value`);
      found.set(arg, next);
      index += 1;
    } else if (values.includes("--root") && /^[^-]/.test(arg)) folders.push(arg);
    else throw new InputError(`unknown argument ${arg}`);
  }
  const [folder] = folders;
  if (folder !== undefined) {
    if (folders.length > 1 || found.has("--root"))
      throw new InputError(`one project folder, as <folder> or as --root <folder>: ${folder}`);
    if (statSync(folder, { throwIfNoEntry: false })?.isFile() === true)
      throw new InputError(`${folder} is a file: give the project folder, as --root <folder>`);
    found.set("--root", folder);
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
