#!/usr/bin/env bun
/**
 * Shows which .env files Bun loads for a NODE_ENV, in which order, and which
 * file wins for each key, without printing any value.
 *
 *   bun env-files.ts [--root <dir>] [--node-env <value> | --test] [--json]
 *
 * The rules it applies (Bun 1.5, references/bun/environment.md): files are read
 * from the working directory only, in increasing precedence `.env`,
 * `.env.<mode>`, `.env.local` (skipped under `bun test`), `.env.<mode>.local`,
 * where the mode is "production", "test", or "development" for any other
 * value; a variable set in the shell beats every file.
 *
 * It also warns about two traps: a single-quoted value with a `$` (Bun
 * expands it anyway) and a key defined only in a file that this mode skips.
 *
 * The shell is read from /proc/self/environ on Linux, because the process
 * environment of this script already contains the .env files of its own
 * working directory. Elsewhere the shell column says "unknown".
 *
 * Exit codes:
 *   0  report printed, no warning
 *   1  report printed with warnings
 *   2  input error (missing folder, unreadable file, bad argument)
 *
 * Needs: Bun only. It reads files and changes nothing.
 */

import { existsSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

const USAGE = `Usage: bun env-files.ts [options]

Shows which .env files Bun loads and which file wins for each key.
Values are never printed.

  --root <dir>        the folder Bun would start in (default: the current directory)
  --node-env <value>  the NODE_ENV to explain (default: the NODE_ENV of the shell)
  --test              explain a bun test run (NODE_ENV=test)
  --json              print the report as JSON
  --help              print this text

Exit codes: 0 no warning, 1 warnings, 2 input error.`;

class InputError extends Error {}

interface FileReport {
  readonly name: string;
  readonly state: "loaded" | "missing" | "skipped";
  readonly keys: readonly string[];
}

interface KeyReport {
  readonly key: string;
  readonly winner: string;
  readonly definedIn: readonly string[];
}

interface Report {
  readonly root: string;
  readonly nodeEnv: string | null;
  readonly mode: string;
  readonly files: readonly FileReport[];
  readonly keys: readonly KeyReport[];
  readonly warnings: readonly string[];
}

const KEY_LINE = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_.-]*)\s*=\s*(.*)$/;

/** Key names of a dotenv file, skipping lines inside multi-line quoted values. */
function parseKeys(text: string, file: string, warnings: string[]): string[] {
  const keys: string[] = [];
  let openQuote: string | null = null;
  text.split("\n").forEach((line, index) => {
    if (openQuote !== null) {
      if (line.includes(openQuote)) openQuote = null;
      return;
    }
    if (/^\s*(#|$)/.test(line)) return;
    const match = KEY_LINE.exec(line);
    if (match === null) return;
    const key = match[1];
    if (key === undefined) return;
    const value = (match[2] ?? "").trim();
    keys.push(key);
    const quote = value[0];
    if ((quote === '"' || quote === "'" || quote === "`") && value.indexOf(quote, 1) === -1)
      openQuote = quote;
    if (quote === "'" && /(^|[^\\])\$[{A-Za-z0-9_]/.test(value)) {
      warnings.push(
        `${file}:${index + 1}: ${key} has a $ inside single quotes; Bun expands it anyway, escape it as \\$`,
      );
    }
  });
  return keys;
}

function shellKeys(): Set<string> | null {
  try {
    const raw = readFileSync("/proc/self/environ", "utf8");
    return new Set(
      raw
        .split("\0")
        .map((entry) => entry.slice(0, entry.indexOf("=")))
        .filter((key) => key !== ""),
    );
  } catch {
    return null;
  }
}

function explain(root: string, nodeEnv: string | null): Report {
  if (!existsSync(root) || !statSync(root).isDirectory())
    throw new InputError(`not a folder: ${root}`);
  const mode = nodeEnv === "production" || nodeEnv === "test" ? nodeEnv : "development";
  const order = [".env", `.env.${mode}`, ".env.local", `.env.${mode}.local`];
  const warnings: string[] = [];
  const files: FileReport[] = [];
  for (const name of order) {
    const path = join(root, name);
    if (!existsSync(path)) {
      files.push({ name, state: "missing", keys: [] });
      continue;
    }
    let text: string;
    try {
      text = readFileSync(path, "utf8");
    } catch (error) {
      throw new InputError(
        `cannot read ${path}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    const keys = parseKeys(text, name, warnings);
    const skipped = mode === "test" && name === ".env.local";
    files.push({ name, state: skipped ? "skipped" : "loaded", keys });
  }

  const shell = shellKeys();
  const byKey = new Map<string, string[]>();
  for (const file of files) {
    if (file.state !== "loaded") continue;
    for (const key of file.keys) byKey.set(key, [...(byKey.get(key) ?? []), file.name]);
  }
  const keys: KeyReport[] = [...byKey.entries()]
    .toSorted(([a], [b]) => a.localeCompare(b))
    .map(([key, definedIn]) => {
      // Every entry of byKey was created with the name of the file that defines it.
      const last = definedIn.at(-1) ?? "";
      return {
        key,
        definedIn,
        winner: shell === null ? `${last} (shell unknown)` : shell.has(key) ? "shell" : last,
      };
    });

  for (const file of files.filter((candidate) => candidate.state === "skipped")) {
    for (const key of file.keys.filter((candidate) => !byKey.has(candidate))) {
      warnings.push(`${file.name}: ${key} is defined only in a file that ${mode} runs skip`);
    }
  }
  return { root, nodeEnv, mode, files, keys, warnings };
}

function print(report: Report): void {
  console.log(`folder: ${report.root}`);
  console.log(`NODE_ENV: ${report.nodeEnv ?? "(unset)"}, mode: ${report.mode}`);
  console.log("files, in increasing precedence:");
  for (const file of report.files) {
    const detail = file.state === "missing" ? "" : ` (${file.keys.length} keys)`;
    console.log(`  ${file.state.padEnd(7)} ${file.name}${detail}`);
  }
  if (report.keys.length > 0) {
    console.log("keys, winner first:");
    for (const key of report.keys) {
      const others = key.definedIn.filter((name) => name !== key.winner);
      console.log(
        `  ${key.key}: ${key.winner}${others.length > 0 ? `  (also in ${others.join(", ")})` : ""}`,
      );
    }
  }
  for (const warning of report.warnings) console.log(`warning: ${warning}`);
}

function main(): number {
  const argv = process.argv.slice(2);
  if (argv.includes("--help")) {
    console.log(USAGE);
    return 0;
  }
  let root = process.cwd();
  let nodeEnv: string | null = process.env.NODE_ENV ?? null;
  let json = false;
  try {
    for (let index = 0; index < argv.length; index++) {
      const argument = argv[index];
      if (argument === "--json") json = true;
      else if (argument === "--test") nodeEnv = "test";
      else if (argument === "--root" || argument === "--node-env") {
        const value = argv[++index];
        if (value === undefined || value.startsWith("--"))
          throw new InputError(`${argument} needs a value`);
        if (argument === "--root") root = resolve(value);
        else nodeEnv = value;
      } else throw new InputError(`unknown argument ${argument}`);
    }
    const report = explain(root, nodeEnv);
    if (json) console.log(JSON.stringify(report, null, 2));
    else print(report);
    return report.warnings.length === 0 ? 0 : 1;
  } catch (error) {
    if (!(error instanceof InputError)) throw error;
    console.error(`input error: ${error.message}`);
    return 2;
  }
}

process.exit(main());
