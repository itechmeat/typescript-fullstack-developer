#!/usr/bin/env bun
/**
 * Scans a built front end (the `dist` folder of `vite build`) for things
 * that must never be deployed to browsers:
 *
 *   secret-value        the value of a non-public variable from a .env file
 *                       (or from the environment, with --secret-name) found
 *                       in an output file
 *   private-key         a PEM private key block in an output file
 *   source-map          a .map file (with build.sourcemap "hidden" too)
 *   forbidden-file      a dotenv file, key or certificate, TypeScript source
 *                       or backup in the output (usually from public/)
 *   build-metadata      .vite/manifest.json and other files of .vite/ (warning)
 *   public-secret-name  a public (prefixed) variable whose name says secret
 *                       and whose value is in the output (warning)
 *
 *   bun bundle-leak-scan.ts [--dist dist] [--root .] [--env-dir <dir>]
 *       [--prefix VITE_]... [--secret-name NAME]... [--min-length 8]
 *       [--allow-maps] [--json]
 *
 * Values are never printed, only variable names and file paths. It reads
 * files only and changes nothing.
 *
 * Exit codes:
 *   0  no error (warnings may be listed)
 *   1  at least one error
 *   2  input error (no dist folder, no file in it, bad argument, unreadable rules)
 *
 * Needs: Bun. Rules: assets/vite/audit-rules.json (relative to this script).
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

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

class InputError extends Error {}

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
    prefixes: prefixes.length > 0 ? prefixes : ["VITE_"],
    secretNames,
    minLength,
    allowMaps,
    json,
    rulesPath,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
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

/** KEY=VALUE pairs of a .env file. Quotes are removed; unquoted values lose a trailing comment. */
function parseDotenv(text: string): Map<string, string> {
  const values = new Map<string, string>();
  for (const raw of text.split(/\r?\n/)) {
    const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_.]*)\s*=\s*(.*)$/.exec(raw);
    if (match === null) continue;
    const [, key, rest] = match;
    if (key === undefined || rest === undefined) continue;
    let value = rest.trim();
    const quote = value[0];
    if ((quote === '"' || quote === "'" || quote === "`") && value.lastIndexOf(quote) > 0) {
      value = value.slice(1, value.lastIndexOf(quote));
    } else {
      value = value.replace(/\s+#.*$/, "").trim();
    }
    values.set(key, value);
  }
  return values;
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

function isBinary(bytes: Uint8Array): boolean {
  const end = Math.min(bytes.length, 8192);
  for (let index = 0; index < end; index++) if (bytes[index] === 0) return true;
  return false;
}

interface Candidate {
  readonly key: string;
  readonly source: string;
  readonly value: string;
  readonly isPublic: boolean;
}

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
  const worthChecking = (value: string): boolean =>
    value.length >= minLength &&
    !trivial.has(value.toLowerCase()) &&
    !/^\d+$/.test(value) &&
    !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/?$/.test(value);

  const candidates: Candidate[] = [];
  let envNames: string[] = [];
  try {
    envNames = readdirSync(options.envDir).filter((name) => /^\.env(\..+)?$/.test(name));
  } catch {
    process.stderr.write(
      `bundle-leak-scan: cannot read ${options.envDir}; no .env values checked\n`,
    );
  }
  for (const name of envNames) {
    let text: string;
    try {
      text = readFileSync(join(options.envDir, name), "utf8");
    } catch {
      continue;
    }
    for (const [key, value] of parseDotenv(text)) {
      if (worthChecking(value))
        candidates.push({ key, source: name, value, isPublic: isPublicKey(key) });
    }
  }
  for (const key of options.secretNames) {
    const value = process.env[key];
    if (value === undefined)
      process.stderr.write(`bundle-leak-scan: ${key} is not set in the environment; skipped\n`);
    else if (worthChecking(value))
      candidates.push({ key, source: "environment", value, isPublic: false });
  }
  process.stderr.write(
    `bundle-leak-scan: ${candidates.filter((c) => !c.isPublic).length} secret value(s) from ${envNames.length} .env file(s) and ${options.secretNames.length} named variable(s)\n`,
  );

  const forbidden = new RegExp(rules.forbiddenPublicFiles, "i");
  const privateKey = new RegExp(rules.privateKeyPattern);
  const findings: Finding[] = [];
  const reported = new Set<string>();

  for (const path of files) {
    const file = relative(options.dist, path).split("\\").join("/");
    const base = file.split("/").pop() ?? file;
    if (file.startsWith(".vite/")) {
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
    } else if (forbidden.test(base)) {
      findings.push({
        severity: "error",
        rule: "forbidden-file",
        file,
        detail:
          "this kind of file must not be served (dotenv, key, certificate, source or backup); it usually comes from public/",
      });
    }
    const bytes = readFileSync(path);
    if (isBinary(bytes)) continue;
    const text = bytes.toString("utf8");
    if (privateKey.test(text))
      findings.push({
        severity: "error",
        rule: "private-key",
        file,
        detail: "contains a PEM private key block",
      });
    for (const candidate of candidates) {
      if (!text.includes(candidate.value)) continue;
      const id = `${candidate.key}|${candidate.source}|${file}`;
      if (reported.has(id)) continue;
      reported.add(id);
      if (!candidate.isPublic) {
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
    if (error instanceof InputError) {
      process.stderr.write(`bundle-leak-scan: ${error.message}\n`);
      return 2;
    }
    throw error;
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
