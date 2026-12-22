#!/usr/bin/env bun
/**
 * Checks the precache list that the build injected into a service worker
 * (Workbox `injectManifest` or `generateSW`, as vite-plugin-pwa writes it)
 * against the files of the build folder.
 *
 *   bun precache-audit.ts --dist <dir> [--sw <name>] [--max-total <bytes>] [--json] [--strict]
 *
 * Reports:
 *   error  the worker still contains self.__WB_MANIFEST (nothing injected)
 *   error  no precache list found in the worker
 *   error  a listed file is not in the build: install fails, the new version never activates
 *   error  a source map is precached
 *   error  a file without a hash in its name has revision null: it never updates
 *   error  the worker's own file name carries a content hash: its URL must stay the same
 *   error  the list has no HTML entry: the app shell is not there offline
 *   warn   a URL is listed twice
 *   warn   the worker points at a source map (sourceMappingURL)
 *   warn   the total precache size is above --max-total
 * It always prints the number of entries and the total size.
 *
 * It reads files only and changes nothing.
 *
 * Exit codes:
 *   0  no error (warnings may be listed)
 *   1  at least one error, or with --strict at least one finding
 *   2  input error (no dist folder, no service worker file, bad argument)
 *
 * Needs: Bun.
 */

import { existsSync, readFileSync, statSync } from "node:fs";
import { basename, join, resolve } from "node:path";

type Severity = "error" | "warn";

interface Finding {
  readonly severity: Severity;
  readonly rule: string;
  readonly message: string;
}

interface Entry {
  readonly url: string;
  readonly revision: string | null;
}

class InputError extends Error {}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const USAGE = `Usage: bun precache-audit.ts --dist <dir> [options]

Checks the precache list injected into a built service worker against the
files of the build. Reads files only.

  --dist <dir>          the build folder
  --sw <name>           the service worker file in it (default: sw.js)
  --max-total <bytes>   warn when the precached files together are larger
  --json                print the result as JSON
  --strict              exit 1 on warnings too
  --help                print this text

Exit codes: 0 no error, 1 errors (or any finding with --strict), 2 input error.`;

interface Options {
  readonly dist: string;
  readonly sw: string;
  readonly maxTotal: number | undefined;
  readonly json: boolean;
  readonly strict: boolean;
}

function parseArgs(argv: readonly string[]): Options | "help" {
  let dist: string | undefined;
  let sw = "sw.js";
  let maxTotal: number | undefined;
  let json = false;
  let strict = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const value = () => {
      const next = argv[i + 1];
      if (next === undefined || next.startsWith("--")) throw new InputError(`${arg} needs a value`);
      i += 1;
      return next;
    };
    if (arg === "--help" || arg === "-h") return "help";
    else if (arg === "--dist") dist = resolve(value());
    else if (arg === "--sw") sw = value();
    else if (arg === "--max-total") {
      const n = Number(value());
      if (!Number.isInteger(n) || n <= 0)
        throw new InputError("--max-total needs a positive whole number of bytes");
      maxTotal = n;
    } else if (arg === "--json") json = true;
    else if (arg === "--strict") strict = true;
    else throw new InputError(`unknown argument: ${arg}`);
  }
  if (dist === undefined) throw new InputError("give --dist <dir>");
  return { dist, sw, maxTotal, json, strict };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Finds the JSON array of {revision, url} objects that Workbox injected. */
export function extractPrecacheList(source: string): Entry[] | undefined {
  const start = source.search(/\[\s*\{\s*"(revision|url)"\s*:/);
  if (start === -1) return /\[\s*\]/.test(source) && source.includes("precache") ? [] : undefined;
  let depth = 0;
  let inString = false;
  for (let i = start; i < source.length; i += 1) {
    const ch = source[i];
    if (inString) {
      if (ch === "\\") i += 1;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "[" || ch === "{") depth += 1;
    else if (ch === "]" || ch === "}") {
      depth -= 1;
      if (depth === 0) {
        try {
          const parsed: unknown = JSON.parse(source.slice(start, i + 1));
          if (!Array.isArray(parsed)) return undefined;
          const list: readonly unknown[] = parsed;
          return list.flatMap((e): Entry[] => {
            if (!isRecord(e)) return [];
            const { url, revision } = e;
            return typeof url === "string"
              ? [{ url, revision: typeof revision === "string" ? revision : null }]
              : [];
          });
        } catch {
          return undefined;
        }
      }
    }
  }
  return undefined;
}

/**
 * True when a file name carries a content hash, as bundlers write it
 * (name-Hash8.ext). The last segment of eight or more characters of the
 * hash alphabet counts when it holds a digit or both upper- and lower-case
 * letters: Rolldown wrote `index-BAqQKVfH.js`, with no digit. A segment of
 * lower-case letters only is a word (`apple-touch-icon.png`), not a hash.
 */
export const hasHash = (path: string): boolean => {
  const match = /[-.]([A-Za-z0-9_-]{8,})\.[a-z0-9]+$/.exec(basename(path));
  const segment = match?.[1] ?? "";
  return /[0-9]/.test(segment) || (/[A-Z]/.test(segment) && /[a-z]/.test(segment));
};

export interface Report {
  readonly sw: string;
  readonly entries: number;
  readonly totalBytes: number;
  readonly findings: readonly Finding[];
}

export function auditPrecache(dist: string, swName: string, maxTotal: number | undefined): Report {
  const swPath = join(dist, swName);
  if (!existsSync(swPath)) throw new InputError(`no service worker at ${swPath} (use --sw)`);
  const source = readFileSync(swPath, "utf8");
  const findings: Finding[] = [];
  const add = (severity: Severity, rule: string, message: string) =>
    findings.push({ severity, rule, message });

  if (hasHash(swName))
    add(
      "error",
      "sw-url",
      `the service worker ${swName} has a content hash in its name; its URL must not change between releases`,
    );
  if (/\/\/[#@]\s*sourceMappingURL=/.test(source))
    add("warn", "sw-sourcemap", `${swName} points at a source map; do not deploy maps`);
  if (source.includes("self.__WB_MANIFEST") || source.includes("__WB_MANIFEST")) {
    add(
      "error",
      "not-injected",
      "the worker still contains __WB_MANIFEST: the precache list was never injected",
    );
    return { sw: swPath, entries: 0, totalBytes: 0, findings };
  }
  const entries = extractPrecacheList(source);
  if (entries === undefined || entries.length === 0) {
    add("error", "no-list", "no precache list found in the worker: nothing is available offline");
    return { sw: swPath, entries: 0, totalBytes: 0, findings };
  }

  let total = 0;
  const seen = new Set<string>();
  let html = false;
  for (const entry of entries) {
    const path = new URL(entry.url, "https://app.invalid/").pathname.replace(/^\//, "");
    if (seen.has(path))
      add(
        "warn",
        "duplicate",
        `${entry.url} is listed twice (a glob pattern and includeAssets or manifest icons both add it)`,
      );
    seen.add(path);
    if (path.endsWith(".html")) html = true;
    if (path.endsWith(".map"))
      add(
        "error",
        "sourcemap",
        `${entry.url}: a source map is precached and served to every visitor`,
      );
    if (entry.revision === null && !hasHash(path))
      add(
        "error",
        "revision",
        `${entry.url}: revision null but no hash in the name; it will never update`,
      );
    const file = join(dist, path);
    if (!existsSync(file) || !statSync(file).isFile()) {
      add(
        "error",
        "missing",
        `${entry.url} is listed but not in the build; install fails and the new version never activates`,
      );
      continue;
    }
    total += statSync(file).size;
  }
  if (!html) add("error", "no-shell", "no HTML file is precached: the app does not start offline");
  if (maxTotal !== undefined && total > maxTotal)
    add(
      "warn",
      "size",
      `precache is ${total} bytes, above --max-total ${maxTotal}; every install downloads all of it`,
    );
  return { sw: swPath, entries: entries.length, totalBytes: total, findings };
}

function main(argv: readonly string[]): number {
  let options: Options | "help";
  try {
    options = parseArgs(argv);
  } catch (error) {
    console.error(`precache-audit: ${messageOf(error)}\n\n${USAGE}`);
    return 2;
  }
  if (options === "help") {
    console.log(USAGE);
    return 0;
  }
  if (!existsSync(options.dist) || !statSync(options.dist).isDirectory()) {
    console.error(`precache-audit: no such folder: ${options.dist}`);
    return 2;
  }
  let report: Report;
  try {
    report = auditPrecache(options.dist, options.sw, options.maxTotal);
  } catch (error) {
    if (error instanceof InputError) {
      console.error(`precache-audit: ${error.message}`);
      return 2;
    }
    throw error;
  }
  const errors = report.findings.filter((f) => f.severity === "error").length;
  if (options.json) console.log(JSON.stringify(report, null, 2));
  else {
    console.log(`service worker: ${report.sw}`);
    console.log(`precache: ${report.entries} entries, ${report.totalBytes} bytes`);
    for (const f of report.findings) console.log(`${f.severity.padEnd(5)} ${f.rule}: ${f.message}`);
    console.log(`${errors} error(s), ${report.findings.length - errors} warning(s)`);
  }
  return errors > 0 || (options.strict && report.findings.length > 0) ? 1 : 0;
}

if (import.meta.main) process.exit(main(process.argv.slice(2)));
