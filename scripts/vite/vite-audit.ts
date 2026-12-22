#!/usr/bin/env bun
/**
 * Checks a Vite project against the rules of the topic `vite`: the Vite
 * version, deprecated and unsafe options in vite.config.*, the type check
 * in the build, the TypeScript setup Vite depends on, .gitignore, files in
 * public/, secret-looking public variables, replaced packages, and files
 * that run the Vite API under Bun with .env loading on.
 *
 *   bun vite-audit.ts [--root <dir>] [--rules <file>] [--json] [--strict]
 *
 * It reads files only; it never runs the project, the config or a package
 * manager, and it changes nothing. Values of environment variables are
 * never printed, only their names.
 *
 * Exit codes:
 *   0  no error (warnings may be listed)
 *   1  at least one error, or with --strict at least one finding
 *   2  input error (no package.json, unreadable rules, bad argument)
 *
 * Needs: Bun. Rules: assets/vite/audit-rules.json (found relative to this
 * script, or given with --rules).
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

type Severity = "error" | "warn";

interface Finding {
  readonly severity: Severity;
  readonly rule: string;
  readonly file: string;
  readonly line?: number;
  readonly message: string;
  readonly fix: string;
}

interface ConfigPattern {
  readonly id: string;
  readonly severity: Severity;
  readonly pattern: string;
  readonly message: string;
  readonly fix: string;
}

interface Rules {
  readonly minimumMajor: number;
  readonly configPatterns: readonly ConfigPattern[];
  readonly replacedPackages: readonly { readonly name: string; readonly use: string }[];
  readonly secretNamePattern: string;
  readonly forbiddenPublicFiles: string;
}

class InputError extends Error {}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const USAGE = `Usage: bun vite-audit.ts [options]

Checks a Vite project against the rules of the topic vite. Reads files
only and changes nothing.

  --root <dir>    the project folder (default: the current directory)
  --rules <file>  the rule list (default: assets/vite/audit-rules.json of the skill)
  --json          print the findings as JSON
  --strict        exit 1 on warnings too
  --help          print this text

Exit codes: 0 no error, 1 errors (or any finding with --strict), 2 input error.`;

interface Options {
  readonly root: string;
  readonly rulesPath: string;
  readonly json: boolean;
  readonly strict: boolean;
}

function parseArgs(argv: readonly string[]): Options | "help" {
  let root = process.cwd();
  let rulesPath = resolve(dirname(import.meta.path), "../../assets/vite/audit-rules.json");
  let json = false;
  let strict = false;
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    const next = (): string => {
      const value = argv[++index];
      if (value === undefined || value.startsWith("--"))
        throw new InputError(`${arg} needs a value`);
      return value;
    };
    if (arg === "--help" || arg === "-h") return "help";
    else if (arg === "--root") root = resolve(next());
    else if (arg === "--rules") rulesPath = resolve(next());
    else if (arg === "--json") json = true;
    else if (arg === "--strict") strict = true;
    else throw new InputError(`unknown argument: ${arg}`);
  }
  return { root, rulesPath, json, strict };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Parses JSON that may hold comments and trailing commas, as tsconfig files do. */
function parseJsonc(text: string): unknown {
  let out = "";
  let inString = false;
  for (let index = 0; index < text.length; index++) {
    const char = text.charAt(index);
    const next = text[index + 1];
    if (inString) {
      out += char;
      if (char === "\\") out += text[++index] ?? "";
      else if (char === '"') inString = false;
    } else if (char === '"') {
      inString = true;
      out += char;
    } else if (char === "/" && next === "/") {
      while (index < text.length && text[index] !== "\n") index++;
      out += "\n";
    } else if (char === "/" && next === "*") {
      const end = text.indexOf("*/", index + 2);
      if (end === -1) break;
      out += text.slice(index, end + 2).replace(/[^\n]/g, " ");
      index = end + 1;
    } else {
      out += char;
    }
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, "$1"));
}

/** Removes JavaScript comments but keeps line numbers and string contents. */
function stripJsComments(text: string): string {
  let out = "";
  let quote: string | null = null;
  for (let index = 0; index < text.length; index++) {
    const char = text.charAt(index);
    const next = text[index + 1];
    if (quote !== null) {
      out += char;
      if (char === "\\") out += text[++index] ?? "";
      else if (char === quote) quote = null;
    } else if (char === '"' || char === "'" || char === "`") {
      quote = char;
      out += char;
    } else if (char === "/" && next === "/") {
      while (index < text.length && text[index] !== "\n") index++;
      out += "\n";
    } else if (char === "/" && next === "*") {
      const end = text.indexOf("*/", index + 2);
      const stop = end === -1 ? text.length : end + 2;
      out += text.slice(index, stop).replace(/[^\n]/g, " ");
      index = stop - 1;
    } else {
      out += char;
    }
  }
  return out;
}

function lineOf(text: string, offset: number): number {
  let line = 1;
  for (let index = 0; index < offset && index < text.length; index++)
    if (text[index] === "\n") line++;
  return line;
}

/** The `.gitignore` files that Git reads for a folder: its own and those above it, up to the repository. */
function gitignoreOf(folder: string): string {
  const own = readText(join(folder, ".gitignore")) ?? "";
  const above = dirname(folder);
  if (existsSync(join(folder, ".git")) || above === folder) return own;
  return `${gitignoreOf(above)}\n${own}`;
}

function readText(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

function isConfigPattern(value: unknown): value is ConfigPattern {
  if (!isRecord(value)) return false;
  const { id, severity, pattern, message, fix } = value;
  return (
    typeof id === "string" &&
    (severity === "error" || severity === "warn") &&
    typeof pattern === "string" &&
    typeof message === "string" &&
    typeof fix === "string"
  );
}

function isReplacedPackage(value: unknown): value is Rules["replacedPackages"][number] {
  return isRecord(value) && typeof value.name === "string" && typeof value.use === "string";
}

function isRules(value: unknown): value is Rules {
  return (
    isRecord(value) &&
    typeof value.minimumMajor === "number" &&
    Array.isArray(value.configPatterns) &&
    value.configPatterns.every(isConfigPattern) &&
    Array.isArray(value.replacedPackages) &&
    value.replacedPackages.every(isReplacedPackage) &&
    typeof value.secretNamePattern === "string" &&
    typeof value.forbiddenPublicFiles === "string"
  );
}

function loadRules(path: string): Rules {
  const text = readText(path);
  if (text === null) throw new InputError(`cannot read rules: ${path}`);
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (error) {
    throw new InputError(`rules file is not valid JSON: ${path}: ${messageOf(error)}`);
  }
  if (!isRules(data)) throw new InputError(`rules file has an unexpected shape: ${path}`);
  return data;
}

/** Parses KEY=VALUE lines of a .env file; returns the keys only. */
function envKeys(text: string): string[] {
  const keys: string[] = [];
  for (const raw of text.split("\n")) {
    const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_.]*)\s*=/.exec(raw);
    if (match?.[1] !== undefined) keys.push(match[1]);
  }
  return keys;
}

function walk(dir: string, limit = 5000): string[] {
  const files: string[] = [];
  const stack = [dir];
  while (files.length < limit) {
    const current = stack.pop();
    if (current === undefined) break;
    let entries: string[];
    try {
      entries = readdirSync(current);
    } catch {
      continue;
    }
    for (const name of entries) {
      const path = join(current, name);
      let isDir = false;
      try {
        isDir = statSync(path).isDirectory();
      } catch {
        continue;
      }
      if (isDir) {
        if (name !== "node_modules") stack.push(path);
      } else files.push(path);
    }
  }
  return files;
}

function audit(options: Options, rules: Rules): Finding[] {
  const { root } = options;
  const findings: Finding[] = [];
  const add = (finding: Finding): void => {
    findings.push(finding);
  };
  const rel = (path: string): string => relative(root, path) || ".";

  // package.json -------------------------------------------------------------
  const pkgPath = join(root, "package.json");
  const pkgText = readText(pkgPath);
  if (pkgText === null) throw new InputError(`no package.json in ${root}`);
  let pkg: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(pkgText);
    if (!isRecord(parsed)) throw new Error("not an object");
    pkg = parsed;
  } catch (error) {
    throw new InputError(`package.json is not valid JSON: ${messageOf(error)}`);
  }
  const deps: Record<string, string> = {};
  for (const field of [
    "dependencies",
    "devDependencies",
    "optionalDependencies",
    "peerDependencies",
  ]) {
    const value = pkg[field];
    if (isRecord(value))
      for (const [name, range] of Object.entries(value))
        if (typeof range === "string") deps[name] = range;
  }
  const scripts: Record<string, string> = {};
  if (isRecord(pkg.scripts))
    for (const [name, body] of Object.entries(pkg.scripts))
      if (typeof body === "string") scripts[name] = body;

  const viteRange = deps.vite;
  if (viteRange === undefined) {
    add({
      severity: "error",
      rule: "vite-missing",
      file: "package.json",
      message: "vite is not a dependency of this package",
      fix: "bun add -d vite",
    });
  } else if (viteRange.startsWith("^")) {
    add({
      severity: "warn",
      rule: "vite-caret-range",
      file: "package.json",
      message: `vite range ${viteRange} lets a new minor (with possible type changes) arrive with any install`,
      fix: "Pin the minor: ~x.y.z",
    });
  }
  const installedText = readText(join(root, "node_modules", "vite", "package.json"));
  if (installedText !== null) {
    let installed: unknown;
    try {
      installed = JSON.parse(installedText);
    } catch (error) {
      throw new InputError(`node_modules/vite/package.json is not valid JSON: ${messageOf(error)}`);
    }
    const field = isRecord(installed) ? installed.version : undefined;
    const version = typeof field === "string" ? field : "";
    const major = Number(version.split(".")[0]);
    if (Number.isFinite(major) && major < rules.minimumMajor) {
      add({
        severity: "error",
        rule: "vite-old-major",
        file: "node_modules/vite",
        message: `installed Vite ${version} is older than major ${rules.minimumMajor}`,
        fix: "Upgrade one major at a time (references/vite/upgrading.md)",
      });
    }
  }
  for (const replaced of rules.replacedPackages) {
    if (deps[replaced.name] !== undefined) {
      add({
        severity: "warn",
        rule: "replaced-package",
        file: "package.json",
        message: `${replaced.name} is not needed with Vite 8`,
        fix: replaced.use,
      });
    }
  }

  // vite.config.* --------------------------------------------------------------
  const configNames = [
    "vite.config.ts",
    "vite.config.mts",
    "vite.config.cts",
    "vite.config.js",
    "vite.config.mjs",
    "vite.config.cjs",
  ];
  const configName = configNames.find((name) => existsSync(join(root, name)));
  let configText = "";
  if (configName !== undefined) {
    configText = stripJsComments(readText(join(root, configName)) ?? "");
    if (!configName.endsWith("ts")) {
      add({
        severity: "warn",
        rule: "config-not-typescript",
        file: configName,
        message: "the config is not TypeScript, so unknown options are not caught",
        fix: "Rename to vite.config.ts and include it in tsconfig.node.json",
      });
    }
    for (const rule of rules.configPatterns) {
      const regex = new RegExp(rule.pattern, "gm");
      for (const match of configText.matchAll(regex)) {
        add({
          severity: rule.severity,
          rule: rule.id,
          file: configName,
          line: lineOf(configText, match.index ?? 0),
          message: rule.message,
          fix: rule.fix,
        });
      }
    }
  }

  // Type check in the build ------------------------------------------------------
  const TYPECHECK = /\btsc\b|\bbun\s+check\b|\bvue-tsc\b/;
  const expand = (body: string, depth = 0): string => {
    if (depth > 3) return body;
    return body.replace(
      /\b(?:bun|npm|pnpm|yarn)\s+(?:run\s+)?([\w:.-]+)/g,
      (whole, name: string) => {
        const target = scripts[name];
        return target === undefined ? whole : `${whole} ${expand(target, depth + 1)}`;
      },
    );
  };
  const buildName =
    Object.keys(scripts).find((name) => name === "build") ??
    Object.keys(scripts).find((name) => /\bvite\s+build\b/.test(scripts[name] ?? ""));
  if (buildName !== undefined) {
    const full = expand(`${scripts[`pre${buildName}`] ?? ""} ${scripts[buildName] ?? ""}`);
    if (/\bvite\s+build\b/.test(full) && !TYPECHECK.test(full)) {
      add({
        severity: "error",
        rule: "build-without-typecheck",
        file: "package.json",
        message: `script "${buildName}" runs vite build without a type check; Vite never checks types`,
        fix: '"build": "bun run typecheck && vite build" with "typecheck": "bun check"',
      });
    }
  }
  const rootTsconfigText = readText(join(root, "tsconfig.json"));
  let rootTsconfig: Record<string, unknown> | null = null;
  if (rootTsconfigText !== null) {
    try {
      const parsed = parseJsonc(rootTsconfigText);
      if (isRecord(parsed)) rootTsconfig = parsed;
    } catch {
      add({
        severity: "warn",
        rule: "tsconfig-unreadable",
        file: "tsconfig.json",
        message: "tsconfig.json could not be parsed",
        fix: "Fix its syntax",
      });
    }
  }
  const solutionStyle =
    rootTsconfig !== null &&
    Array.isArray(rootTsconfig.files) &&
    rootTsconfig.files.length === 0 &&
    Array.isArray(rootTsconfig.references);
  if (solutionStyle) {
    for (const [name, body] of Object.entries(scripts)) {
      for (const part of body.split(/&&|;|\|\|/)) {
        if (
          /\btsc\b/.test(part) &&
          /--noEmit\b/.test(part) &&
          !/\s(-b|--build|-p|--project)\b/.test(part)
        ) {
          add({
            severity: "error",
            rule: "typecheck-checks-nothing",
            file: "package.json",
            message: `script "${name}" runs "${part.trim()}" at a root tsconfig with "files": [] and references; it checks no file and exits 0`,
            fix: "bun check, or tsc -b",
          });
        }
      }
    }
  }

  // tsconfig files ----------------------------------------------------------------
  const tsconfigPaths = new Set<string>();
  for (const name of readdirSync(root))
    if (/^tsconfig(\..+)?\.json$/.test(name)) tsconfigPaths.add(join(root, name));
  if (rootTsconfig !== null && Array.isArray(rootTsconfig.references)) {
    for (const ref of rootTsconfig.references) {
      if (isRecord(ref) && typeof ref.path === "string") {
        const path = join(root, ref.path);
        tsconfigPaths.add(path.endsWith(".json") ? path : join(path, "tsconfig.json"));
      }
    }
  }
  let clientTypesFound = false;
  let usesPaths = false;
  const clientConfigs: { file: string; options: Record<string, unknown>; hasExtends: boolean }[] =
    [];
  for (const path of tsconfigPaths) {
    const text = readText(path);
    if (text === null) continue;
    let parsed: unknown;
    try {
      parsed = parseJsonc(text);
    } catch {
      continue;
    }
    if (!isRecord(parsed)) continue;
    const compilerOptions = isRecord(parsed.compilerOptions) ? parsed.compilerOptions : {};
    if (isRecord(compilerOptions.paths)) usesPaths = true;
    const types = Array.isArray(compilerOptions.types) ? compilerOptions.types : [];
    const include = Array.isArray(parsed.include) ? parsed.include.map(String) : [];
    if (types.includes("vite/client")) clientTypesFound = true;
    if (
      include.some(
        (entry) => entry === "src" || entry.startsWith("src/") || entry.startsWith("./src"),
      )
    ) {
      clientConfigs.push({
        file: rel(path),
        options: compilerOptions,
        hasExtends: parsed.extends !== undefined,
      });
    }
  }
  const srcDir = join(root, "src");
  if (!clientTypesFound && existsSync(srcDir)) {
    clientTypesFound = walk(srcDir, 2000).some(
      (file) =>
        file.endsWith(".d.ts") &&
        /reference\s+types=["']vite\/client["']/.test(readText(file) ?? ""),
    );
  }
  if (existsSync(srcDir) && tsconfigPaths.size > 0 && !clientTypesFound) {
    add({
      severity: "error",
      rule: "no-vite-client-types",
      file: "tsconfig",
      message:
        "no tsconfig lists vite/client in types and no .d.ts references it; asset and CSS imports do not type check",
      fix: 'Add "vite/client" to "types" of the app tsconfig',
    });
  }
  for (const config of clientConfigs) {
    const isolated =
      config.options.isolatedModules === true || config.options.verbatimModuleSyntax === true;
    if (!isolated) {
      add({
        severity: config.hasExtends ? "warn" : "error",
        rule: "not-isolated",
        file: config.file,
        message:
          "neither isolatedModules nor verbatimModuleSyntax is set; Vite compiles each file alone",
        fix: "Set both to true",
      });
    }
  }
  if (usesPaths && !/\btsconfigPaths\s*:\s*true/.test(configText)) {
    add({
      severity: "warn",
      rule: "paths-without-option",
      file: configName ?? "vite.config.ts",
      message:
        "tsconfig has paths but resolve.tsconfigPaths is not true; in Vite 8.4 the build resolves them and the dev server does not",
      fix: "resolve.tsconfigPaths: true, or package.json imports",
    });
  }

  // .gitignore, env files, public/ ------------------------------------------------------
  const rootFiles = readdirSync(root);
  const envFiles = rootFiles.filter((name) => /^\.env(\..+)?$/.test(name));
  const gitignore = gitignoreOf(root);
  const ignoresLocal = /^\s*(\*\.local|\.env\*?\.local|\.env\.local|\.env\*)\s*$/m.test(gitignore);
  if (!ignoresLocal) {
    const hasLocal = envFiles.some((name) => name.endsWith(".local"));
    add({
      severity: hasLocal ? "error" : "warn",
      rule: "gitignore-local",
      file: ".gitignore",
      message: hasLocal
        ? "a .env*.local file exists and .gitignore does not ignore *.local"
        : ".gitignore does not ignore *.local",
      fix: "Add *.local to .gitignore",
    });
  }
  if (!/^\s*\/?dist\/?\s*$/m.test(gitignore)) {
    add({
      severity: "warn",
      rule: "gitignore-dist",
      file: ".gitignore",
      message: ".gitignore does not ignore dist",
      fix: "Add dist to .gitignore",
    });
  }
  const prefixMatch = /\benvPrefix\s*:\s*["']([^"']+)["']/.exec(configText);
  const prefix = prefixMatch?.[1] ?? "VITE_";
  const secretName = new RegExp(rules.secretNamePattern, "i");
  for (const name of envFiles) {
    for (const key of envKeys(readText(join(root, name)) ?? "")) {
      if (key.startsWith(prefix) && secretName.test(key.slice(prefix.length))) {
        add({
          severity: "error",
          rule: "public-secret-name",
          file: name,
          message: `${key} is public (prefix ${prefix}) but its name says it is a secret; its value goes into the bundle`,
          fix: "Keep secrets on the server without the prefix; rotate the value if it was built",
        });
      }
    }
  }
  const publicDir = join(root, "public");
  if (existsSync(publicDir)) {
    const forbidden = new RegExp(rules.forbiddenPublicFiles, "i");
    for (const file of walk(publicDir)) {
      const path = relative(publicDir, file).split("\\").join("/");
      const base = path.split("/").pop() ?? path;
      if (forbidden.test(base) || forbidden.test(path)) {
        add({
          severity: "error",
          rule: "public-forbidden-file",
          file: rel(file),
          message:
            "public/ is copied to the build and served unfiltered; this file should not be public",
          fix: "Move it out of public/",
        });
      }
    }
  }

  // Vite API under Bun with .env loading on ---------------------------------------------
  const bunfig = readText(join(root, "bunfig.toml")) ?? "";
  const envOff = /^\s*env\s*=\s*false\s*$/m.test(bunfig);
  if (!envOff) {
    const apiImport =
      /import\s*\{[^}]*\b(build|createServer|preview|createBuilder)\b[^}]*\}\s*from\s*["']vite["']/;
    const candidates = [
      ...rootFiles.map((name) => join(root, name)),
      ...["scripts", "server"].flatMap((dir) =>
        existsSync(join(root, dir)) ? walk(join(root, dir), 500) : [],
      ),
    ].filter((file) => /\.(m|c)?[jt]s$/.test(file) && !/\.(test|spec)\.|vite\.config\./.test(file));
    for (const file of candidates) {
      const text = readText(file);
      if (text === null || !apiImport.test(text)) continue;
      const name = rel(file);
      const safe = Object.values(scripts).some(
        (body) => body.includes(name) && /--no-env-file\b/.test(body),
      );
      if (!safe) {
        add({
          severity: "warn",
          rule: "bun-env-loading",
          file: name,
          message:
            "calls the Vite API; run under Bun it loads .env.development into process.env first, and a production build can ship development values",
          fix: "bun --no-env-file <file>, or env = false in bunfig.toml",
        });
      }
    }
  }

  return findings;
}

function main(): number {
  let options: Options | "help";
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`vite-audit: ${messageOf(error)}\n\n${USAGE}`);
    return 2;
  }
  if (options === "help") {
    console.log(USAGE);
    return 0;
  }
  let findings: Finding[];
  try {
    findings = audit(options, loadRules(options.rulesPath));
  } catch (error) {
    if (error instanceof InputError) {
      console.error(`vite-audit: ${error.message}`);
      return 2;
    }
    throw error;
  }
  findings.sort((a, b) =>
    a.severity === b.severity ? a.file.localeCompare(b.file) : a.severity === "error" ? -1 : 1,
  );
  const errors = findings.filter((finding) => finding.severity === "error").length;
  const warnings = findings.length - errors;
  if (options.json) {
    console.log(JSON.stringify({ root: options.root, errors, warnings, findings }, null, 2));
  } else {
    for (const finding of findings) {
      const where = finding.line === undefined ? finding.file : `${finding.file}:${finding.line}`;
      console.log(
        `${finding.severity.padEnd(5)}  ${finding.rule}  ${where}\n       ${finding.message}\n       fix: ${finding.fix}`,
      );
    }
    console.log(`${errors} error(s), ${warnings} warning(s)`);
  }
  if (errors > 0) return 1;
  if (options.strict && warnings > 0) return 1;
  return 0;
}

process.exit(main());
