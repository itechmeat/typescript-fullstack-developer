#!/usr/bin/env bun
/**
 * Scans a built front end (the `dist` folder of `vite build`) for things
 * that must never be deployed to browsers:
 *
 *   secret-value        the value of a non-public variable from a .env file
 *                       (or from the environment, with --secret-name) found
 *                       in an output file, as it is or as the build escapes
 *                       it (a warning when a public variable has that value)
 *   private-key         a PEM private key with its key material
 *   source-map          a .map file (with build.sourcemap "hidden" too)
 *   forbidden-file      a dotenv file, key, TypeScript source, backup or .git
 *                       in the output (usually from public/)
 *   build-metadata      a file of a .vite/ folder: manifest.json, licenses (warning)
 *   no-secret-checked   no value to look for: no .env file with one and no
 *                       --secret-name (warning)
 *   public-secret-name  a public (prefixed) variable whose name says secret
 *                       and whose value is in the output (warning)
 *
 *   bun bundle-leak-scan.ts [--dist dist] [--root .] [--env-dir <dir>]
 *       [--prefix VITE_]... [--secret-name NAME]... [--min-length 8]
 *       [--allow-maps] [--json]
 *
 * It reads the .env files of every mode as Vite does (`$NAME` expanded) and
 * leaves out examples such as .env.example. Values are never printed, only
 * variable names and file paths. It reads files only and changes nothing.
 * Not found: a value the code encodes (base64, URL) or that stands only in a
 * compressed file; the names of values too short to look for go to stderr.
 *
 * Exit codes:
 *   0  no error (warnings may be listed)
 *   1  at least one error
 *   2  input error (no dist folder, no file in it, bad argument, a file that
 *      cannot be read, a --secret-name that is not set or too short)
 *
 * Needs: Bun. Rules: assets/vite/audit-rules.json (relative to this script).
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { parseEnv } from "node:util";

import { InputError, isRecord } from "../architecture/source.ts";

type Severity = "error" | "warn";

interface Finding {
  readonly severity: Severity;
  readonly rule: string;
  readonly file: string;
  readonly detail: string;
}

interface Options {
  readonly dist: string;
  readonly envDir: string;
  readonly isEnvDirNamed: boolean;
  readonly prefixes: readonly string[];
  readonly secretNames: readonly string[];
  readonly minLength: number | null;
  readonly allowMaps: boolean;
  readonly json: boolean;
  readonly rulesPath: string;
}

interface Rules {
  readonly secretNamePattern: string;
  readonly forbiddenPublicFiles: string;
  readonly privateKeyPattern: string;
  readonly minSecretLength: number;
  readonly trivialValues: readonly string[];
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const USAGE = `Usage: bun bundle-leak-scan.ts [options]

Scans a built front end for secret values, private keys, source maps and
files that must not be deployed. Prints variable names, never values.

  --dist <dir>          the build output (default: dist under --root)
  --root <dir>          the project folder (default: the current directory)
  --env-dir <dir>       where the .env files are (default: --root)
  --prefix <p>          a public prefix, repeatable (default: VITE_)
  --secret-name <NAME>  also look for the value of this variable of the
                        current environment, repeatable (for CI secrets)
  --min-length <n>      ignore values shorter than n (default: 8)
  --allow-maps          do not report .map files (maps are public on purpose)
  --json                print the findings as JSON
  --help                print this text

Exit codes: 0 no error, 1 errors, 2 input error.`;

function parseArgs(argv: readonly string[]): Options | "help" {
  let root = process.cwd();
  let dist: string | null = null;
  let envDir: string | null = null;
  const prefixes: string[] = [];
  const secretNames: string[] = [];
  let minLength: number | null = null;
  let allowMaps = false;
  let json = false;
  let rulesPath = resolve(dirname(import.meta.path), "../../assets/vite/audit-rules.json");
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
    else if (arg === "--dist") dist = next();
    else if (arg === "--env-dir") envDir = next();
    else if (arg === "--prefix") prefixes.push(next());
    else if (arg === "--secret-name") secretNames.push(next());
    else if (arg === "--min-length") {
      const value = Number(next());
      if (!Number.isInteger(value) || value < 1)
        throw new InputError("--min-length needs a positive integer");
      minLength = value;
    } else if (arg === "--allow-maps") allowMaps = true;
    else if (arg === "--json") json = true;
    else if (arg === "--rules") rulesPath = resolve(next());
    else throw new InputError(`unknown argument: ${arg}`);
  }
  return {
    dist: resolve(root, dist ?? "dist"),
    envDir: resolve(root, envDir ?? "."),
    isEnvDirNamed: envDir !== null,
    prefixes: prefixes.length > 0 ? prefixes : ["VITE_"],
    secretNames,
    minLength,
    allowMaps,
    json,
    rulesPath,
  };
}

function isStrings(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === "string");
}

function loadRules(path: string): Rules {
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new InputError(`cannot read rules ${path}: ${messageOf(error)}`);
  }
  const shapeError = new InputError(`rules file has an unexpected shape: ${path}`);
  if (!isRecord(data)) throw shapeError;
  const { secretNamePattern, forbiddenPublicFiles, privateKeyPattern } = data;
  const minSecretLength = data["minSecretLength"] ?? 8;
  const trivialValues = data["trivialValues"] ?? [];
  if (
    typeof secretNamePattern !== "string" ||
    typeof forbiddenPublicFiles !== "string" ||
    typeof privateKeyPattern !== "string" ||
    typeof minSecretLength !== "number" ||
    !isStrings(trivialValues)
  ) {
    throw shapeError;
  }
  return {
    secretNamePattern,
    forbiddenPublicFiles,
    privateKeyPattern,
    minSecretLength,
    trivialValues,
  };
}

/** Files that show which variables exist; Vite loads none of them. */
const EXAMPLE_FILE = /\.(example|sample|template|dist|defaults?)(\.|$)/;

/** A value with `$NAME`, `${NAME}` and `${NAME:-other}` replaced, as Vite does it. */
function expand(value: string, env: Readonly<Record<string, string | undefined>>): string {
  let result = value;
  for (let round = 0; round < 10; round++) {
    const next = result.replace(
      /(?<!\\)\$(?:\{([^{}]+)\}|([A-Za-z_]\w*))/g,
      (_, braced: string | undefined, plain: string | undefined) => {
        const [, key = "", operator, other = ""] =
          /^([^:+-]*)(:?[+-])?(.*)$/s.exec(braced ?? plain ?? "") ?? [];
        const known = env[key] ?? "";
        if (operator?.endsWith("+") === true) return known === "" ? "" : other;
        return known === "" ? other : known;
      },
    );
    if (next === result) break;
    result = next;
  }
  return result.replaceAll("\\$", "$");
}

interface EnvValue {
  readonly key: string;
  readonly source: string;
  readonly value: string;
}

/** The variables of every mode, as written and expanded. */
function envValues(dir: string, names: readonly string[]): EnvValue[] {
  const files = new Map(
    names.map((name) => [name, parseEnv(readFileSync(join(dir, name), "utf8"))] as const),
  );
  const modes = new Set(["", ...names.map((name) => name.replace(/^\.env|\.local$/g, ""))]);
  const found = new Map<string, EnvValue>();
  for (const mode of modes) {
    const merged = new Map<string, EnvValue>();
    for (const source of new Set([".env", ".env.local", `.env${mode}`, `.env${mode}.local`]))
      for (const [key, value] of Object.entries(files.get(source) ?? {}))
        merged.set(key, { key, source, value: value ?? "" });
    const env = {
      ...process.env,
      ...Object.fromEntries([...merged].map(([key, { value }]) => [key, value])),
    };
    for (const { key, source, value } of merged.values())
      for (const form of [value, expand(value, env)])
        found.set(`${key}=${form}`, { key, source, value: form });
  }
  return [...found.values()];
}

/** The texts a build can write for a value: plain, in HTML, and in each kind of JavaScript string. */
function writtenForms(value: string): string[] {
  const html = value.replaceAll("&", "&amp;").replaceAll("<", "&lt;");
  const json = JSON.stringify(value).slice(1, -1);
  const inTemplate = value.replace(/[\\`]|\$(?=\{)/g, "\\$&");
  const oneLine = inTemplate
    .replaceAll("\n", "\\n")
    .replaceAll("\r", "\\r")
    .replaceAll("\t", "\\t");
  const unquoted = json.replaceAll('\\"', '"');
  return [
    ...new Set([
      value,
      html,
      html.replaceAll('"', "&quot;"),
      json,
      JSON.stringify(json).slice(1, -1),
      unquoted,
      unquoted.replaceAll("'", "\\'"),
      inTemplate,
      oneLine,
    ]),
  ].map((form) => Buffer.from(form, "utf8").toString("latin1"));
}

function listFiles(dir: string): string[] {
  const files: string[] = [];
  const stack = [dir];
  for (let current = stack.pop(); current !== undefined; current = stack.pop()) {
    for (const name of readdirSync(current)) {
      const path = join(current, name);
      if (statSync(path).isDirectory()) stack.push(path);
      else files.push(path);
    }
  }
  return files.toSorted();
}

interface Candidate {
  readonly key: string;
  readonly source: string;
  readonly forms: readonly string[];
  readonly isPublic: boolean;
  /** The public variable that has the same value. */
  readonly publicTwin: string | undefined;
}

/** An MPEG transport stream, the other kind of file that ends in .ts. */
const isVideoSegment = (path: string, bytes: Uint8Array): boolean =>
  path.endsWith(".ts") && bytes[0] === 0x47 && (bytes.length <= 188 || bytes[188] === 0x47);

function scan(options: Options, rules: Rules): { files: number; findings: Finding[] } {
  let distStat;
  try {
    distStat = statSync(options.dist);
  } catch {
    throw new InputError(`no build output at ${options.dist}; run the build first or pass --dist`);
  }
  if (!distStat.isDirectory()) throw new InputError(`${options.dist} is not a folder`);
  const files = listFiles(options.dist);
  if (files.length === 0)
    throw new InputError(`no file in ${options.dist}; run the build first or pass --dist`);

  const minLength = options.minLength ?? rules.minSecretLength;
  const trivial = new Set(rules.trivialValues.map((value) => value.toLowerCase()));
  const secretName = new RegExp(rules.secretNamePattern, "i");
  const isPublicKey = (key: string): boolean =>
    options.prefixes.some((prefix) => key.startsWith(prefix));
  const isLong = (value: string): boolean =>
    value.length >= minLength && !trivial.has(value.toLowerCase());
  const worthChecking = (value: string): boolean =>
    isLong(value) &&
    !/^\d+$/.test(value) &&
    !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/?$/.test(value);

  if (options.isEnvDirNamed && statSync(options.envDir, { throwIfNoEntry: false }) === undefined)
    throw new InputError(`no folder ${options.envDir} (--env-dir)`);
  const envNames = readdirSync(options.envDir).filter(
    (name) => /^\.env(\..+)?$/.test(name) && !EXAMPLE_FILE.test(name),
  );
  const values = envValues(options.envDir, envNames);
  const publicTwins = new Map(
    values.filter(({ key }) => isPublicKey(key)).map(({ key, value }) => [value, key]),
  );
  const candidates: Candidate[] = [];
  const skipped = new Set<string>();
  for (const { key, source, value } of values) {
    const isPublic = isPublicKey(key);
    if (worthChecking(value))
      candidates.push({
        key,
        source,
        forms: writtenForms(value),
        isPublic,
        publicTwin: publicTwins.get(value),
      });
    else if (!isPublic) skipped.add(key);
  }
  for (const key of options.secretNames) {
    const value = process.env[key];
    if (value === undefined || value === "")
      throw new InputError(`${key} is not set in the environment, so it was not looked for`);
    if (!isLong(value))
      throw new InputError(
        `the value of ${key} is shorter than --min-length ${minLength} or a common word, so it was not looked for`,
      );
    candidates.push({
      key,
      source: "environment",
      forms: writtenForms(value),
      isPublic: false,
      publicTwin: undefined,
    });
  }
  const secretKeys = new Set(candidates.filter((c) => !c.isPublic).map((c) => c.key));
  const unread = [...skipped].filter((key) => !secretKeys.has(key));
  process.stderr.write(
    `bundle-leak-scan: ${secretKeys.size} secret value(s) from ${envNames.length} .env file(s) and ${options.secretNames.length} named variable(s)\n`,
  );
  if (unread.length > 0)
    process.stderr.write(
      `bundle-leak-scan: too short or too common, not looked for: ${unread.join(", ")}\n`,
    );

  const forbidden = new RegExp(rules.forbiddenPublicFiles, "i");
  const privateKey = new RegExp(rules.privateKeyPattern);
  const findings: Finding[] = [];
  if (!candidates.some((candidate) => !candidate.isPublic))
    findings.push({
      severity: "warn",
      rule: "no-secret-checked",
      file: ".",
      detail:
        "no secret value was looked for; in CI name the variables of the build with --secret-name",
    });
  const reported = new Set<string>();

  for (const path of files) {
    const file = relative(options.dist, path).split("\\").join("/");
    const base = file.split("/").pop() ?? file;
    const bytes = readFileSync(path);
    if (/(^|\/)\.vite\//.test(file)) {
      findings.push({
        severity: "warn",
        rule: "build-metadata",
        file,
        detail:
          "build metadata (manifest, licenses); keep it out of the deploy unless it is meant to be public",
      });
    } else if (base.endsWith(".map")) {
      if (!options.allowMaps)
        findings.push({
          severity: "error",
          rule: "source-map",
          file,
          detail:
            "a source map publishes the source; upload it to error tracking and delete it before deploying",
        });
    } else if (forbidden.test(file) && !isVideoSegment(file, bytes)) {
      findings.push({
        severity: "error",
        rule: "forbidden-file",
        file,
        detail:
          "this kind of file must not be served (dotenv, key, source, backup or .git); it usually comes from public/",
      });
    }
    const text = bytes.toString("latin1");
    if (privateKey.test(text))
      findings.push({
        severity: "error",
        rule: "private-key",
        file,
        detail: "contains a PEM private key",
      });
    for (const candidate of candidates) {
      if (!candidate.forms.some((form) => text.includes(form))) continue;
      const id = `${candidate.key}|${candidate.source}|${file}`;
      if (reported.has(id)) continue;
      reported.add(id);
      const { publicTwin } = candidate;
      if (!candidate.isPublic && publicTwin !== undefined && !secretName.test(candidate.key)) {
        findings.push({
          severity: "warn",
          rule: "secret-value",
          file,
          detail: `contains the value of ${candidate.key} (from ${candidate.source}), which the public variable ${publicTwin} has too`,
        });
      } else if (!candidate.isPublic) {
        findings.push({
          severity: "error",
          rule: "secret-value",
          file,
          detail: `contains the value of ${candidate.key} (from ${candidate.source}); remove it from the client code and rotate it`,
        });
      } else if (secretName.test(candidate.key)) {
        findings.push({
          severity: "warn",
          rule: "public-secret-name",
          file,
          detail: `contains the value of the public variable ${candidate.key}, whose name says secret; public variables are readable by anyone`,
        });
      }
    }
  }
  return { files: files.length, findings };
}

function main(): number {
  let options: Options | "help";
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`bundle-leak-scan: ${messageOf(error)}\n\n${USAGE}\n`);
    return 2;
  }
  if (options === "help") {
    console.log(USAGE);
    return 0;
  }
  let findings: Finding[];
  let files: number;
  try {
    ({ files, findings } = scan(options, loadRules(options.rulesPath)));
  } catch (error) {
    process.stderr.write(`bundle-leak-scan: ${messageOf(error)}\n`);
    return 2;
  }
  findings.sort((a, b) =>
    a.severity === b.severity ? a.file.localeCompare(b.file) : a.severity === "error" ? -1 : 1,
  );
  const errors = findings.filter((finding) => finding.severity === "error").length;
  if (options.json) {
    console.log(
      JSON.stringify(
        { dist: options.dist, files, errors, warnings: findings.length - errors, findings },
        null,
        2,
      ),
    );
  } else {
    for (const finding of findings)
      console.log(
        `${finding.severity.padEnd(5)}  ${finding.rule}  ${finding.file}\n       ${finding.detail}`,
      );
    console.log(`${files} file(s), ${errors} error(s), ${findings.length - errors} warning(s)`);
  }
  return errors > 0 ? 1 : 0;
}

process.exit(main());
