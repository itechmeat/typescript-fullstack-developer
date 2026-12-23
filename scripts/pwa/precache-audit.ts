#!/usr/bin/env bun
/**
 * Checks the precache list that the build injected into a service worker
 * (Workbox `injectManifest` or `generateSW`, as vite-plugin-pwa writes it)
 * against the files of the build folder.
 *
 *   bun precache-audit.ts --dist <dir> [--sw <name>] [--base <path>] [--max-total <bytes>] [--json] [--strict]
 *
 * Reports:
 *   error  the worker still contains self.__WB_MANIFEST (nothing injected)
 *   error  no precache list found in the worker
 *   error  a listed file is not in the build: install fails, the new version never activates
 *   error  a source map is precached
 *   error  a file without a hash in its name has revision null: it never updates
 *   error  a URL is listed twice with different revisions: the worker does not start
 *   error  the worker's own file name carries a content hash: its URL must stay the same
 *   error  the list has no HTML entry: the app shell is not there offline
 *   warn   a URL is listed twice with the same revision
 *   warn   a name that may carry a hash or only look like it (`chapter-DatePicker.js`)
 *   warn   an entry on another origin, or with a computed revision: not checked
 *   warn   the worker points at a source map (sourceMappingURL)
 *   warn   the total precache size is above --max-total
 * It always prints the number of entries and the total size.
 *
 * An entry is an object literal with a `url` text and a `revision`, minified or
 * not, anywhere in the code of the worker. Not read: entries written as plain
 * strings, without `revision`, or in a script the worker imports.
 * A hash of lower-case letters only is taken for a word and reported.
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
  /** Undefined when the code computes it. */
  readonly revision: string | null | undefined;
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
  --base <path>         the path the app is served under, when the list repeats it (default: /)
  --max-total <bytes>   warn when the precached files together are larger
  --json                print the result as JSON
  --strict              exit 1 on warnings too
  --help                print this text

Exit codes: 0 no error, 1 errors (or any finding with --strict), 2 input error.`;

interface Options {
  readonly dist: string;
  readonly sw: string;
  readonly base: string;
  readonly maxTotal: number | undefined;
  readonly json: boolean;
  readonly strict: boolean;
}

function parseArgs(argv: readonly string[]): Options | "help" {
  let dist: string | undefined;
  let sw = "sw.js";
  let base = "/";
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
    else if (arg === "--base") base = `/${value()}/`.replaceAll(/\/+/g, "/");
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
  return { dist, sw, base, maxTotal, json, strict };
}

const TEXT = /"(?:[^"\\\n]|\\[^])*"|'(?:[^'\\\n]|\\[^])*'|`(?:[^`\\]|\\[^])*`/.source;
const COMMENT = /\/\*(?:[^*]|\*(?!\/))*\*\/|\/\/[^\n]*/.source;
const REGEXP =
  /(?<=(?:[(,=:[!&|?{};+*%<>~^-]|\breturn|\btypeof|\bcase)\s*)\/(?![*/])(?:[^\\/[\n]|\\.|\[(?:[^\]\\\n]|\\.)*\])+\//
    .source;
const SPACE = `(?:\\s|${COMMENT})*`;
const KEY = `${SPACE}(?:${TEXT}|[\\w$]+)${SPACE}`;
const VALUE = `(?:${COMMENT}|${TEXT}|(?!/[/*])[^{}[\\]"'\`,()]|\\((?:${TEXT}|[^()"'\`])*\\))+`;
/** An object without another object, list or function in it. */
const PLAIN_OBJECT = `\\{(?:${KEY}(?::${VALUE})?,)*${KEY}(?::${VALUE})?(?:,${SPACE})?\\}`;
const MEMBER = new RegExp(`(${KEY})(?::(${VALUE}))?(?:,|\\}$)`, "g");
const ONE_TEXT = new RegExp(`^${SPACE}(${TEXT})${SPACE}$`);
const ONE_WORD = new RegExp(`^${SPACE}(\\w+(?: 0)?)${SPACE}$`);
/** What is not code: a comment, a text, a regular expression. */
const NOT_CODE = `${COMMENT}|${TEXT}|${REGEXP}`;

const ESCAPES = new Map([
  ["n", "\n"],
  ["r", "\r"],
  ["t", "\t"],
  ["b", "\b"],
  ["f", "\f"],
  ["v", "\v"],
  ["0", "\0"],
  ["\n", ""],
]);

/** The value of a literal text, or undefined when the source is something else or computed. */
function textOf(source: string): string | undefined {
  const quoted = ONE_TEXT.exec(source)?.[1];
  if (quoted === undefined) return undefined;
  const inner = quoted.slice(1, -1);
  if (quoted.startsWith("`") && /(?<!\\)(?:\\\\)*\$\{/.test(inner)) return undefined;
  return inner.replaceAll(
    /\\(?:u\{([\da-f]+)\}|u([\da-f]{4})|x([\da-f]{2})|([^]))/gi,
    (_, long?: string, four?: string, two?: string, one?: string) => {
      const code = long ?? four ?? two;
      if (code !== undefined) return String.fromCodePoint(Number.parseInt(code, 16));
      return ESCAPES.get(one ?? "") ?? one ?? "";
    },
  );
}

/** Finds every precache entry in the code of a worker, or undefined when there is none. */
export function extractPrecacheList(source: string): Entry[] | undefined {
  const entries: Entry[] = [];
  for (const [found] of source.matchAll(new RegExp(`${NOT_CODE}|${PLAIN_OBJECT}`, "g"))) {
    if (!found.startsWith("{")) continue;
    const members = new Map(
      [...found.slice(1).matchAll(MEMBER)].map(([, key = "", value = ""]) => [
        textOf(key) ?? ONE_WORD.exec(key)?.[1],
        value,
      ]),
    );
    const url = textOf(members.get("url") ?? "");
    const revision = members.get("revision");
    if (url === undefined || revision === undefined) continue;
    const word = ONE_WORD.exec(revision)?.[1] ?? "";
    if (/^(?:null|void 0|undefined)$/.test(word)) entries.push({ url, revision: null });
    else entries.push({ url, revision: /^\d+$/.test(word) ? word : textOf(revision) });
  }
  return entries.length === 0 ? undefined : entries;
}

type HashGuess = "hash" | "unsure" | "none";

/** What a part of a name that stands behind a separator, or is the whole name, looks like. */
function guessPart(part: string): HashGuess {
  if (!/^[A-Za-z0-9_-]{8,}$/.test(part) || /^\d+x\d+$/.test(part)) return "none";
  if (!/[0-9A-Z]/.test(part)) return "none"; // lower-case words
  // Capitals only, camel case, a word with a number, a date: a person may have written it.
  // Eight characters are what bundlers write, so letters of that length count as a hash.
  if (/^[A-Z_-]+$/.test(part) && !/^[A-Z]{8}$/.test(part)) return "unsure";
  if (part.length !== 8 && /^[A-Za-z][a-z]{2,}(?:[A-Z][a-z]+)*$/.test(part)) return "unsure";
  if (/^[a-z]*[g-z][a-z]*\d{1,4}$/.test(part)) return "unsure";
  if (/^20\d\d(?:0[1-9]|1[0-2])(?:[0-2]\d|3[01])$/.test(part)) return "unsure";
  const words = part.split(/[-_]/);
  if (words.length === 1) return "hash";
  const written = words.every((word) => /^[A-Za-z]?[a-z]*\d{0,4}$/.test(word));
  return part.length === 8 && !(written && /[a-z]{4}/.test(part)) ? "hash" : "unsure";
}

/**
 * Whether a path carries a content hash, as bundlers write it: `name-Hash8.ext`,
 * `name.hash.chunk.js`, `Hash8.js`, or a folder that is a hash. Rolldown wrote
 * `index-BAqQKVfH.js`, with no digit. A part of lower-case letters only is a word
 * (`apple-touch-icon.png`), also when a hash has none but such letters.
 */
export function guessHash(path: string): HashGuess {
  const folders = path.split("/");
  const pieces = (folders.pop() ?? "").split(".");
  if (pieces.length > 1) pieces.pop();
  if ([...folders, ...pieces].some((name) => guessWhole(name) === "hash")) return "hash";
  let best: HashGuess = pieces.some((name) => guessWhole(name) === "unsure") ? "unsure" : "none";
  for (const [index, piece] of pieces.entries()) {
    const starts = [...piece.matchAll(/[-_~]/g)].map((separator) => separator.index + 1);
    for (const start of index === 0 ? starts : [0, ...starts]) {
      const guess = guessPart(piece.slice(start));
      if (guess === "hash") return "hash";
      if (guess === "unsure") best = "unsure";
    }
  }
  return best;
}

/** A whole name is a hash only when no word could look like it: `DatePicker.js` is a name. */
function guessWhole(name: string): HashGuess {
  if (guessPart(name) !== "hash") return "none";
  const words = /^[A-Za-z][a-z]{2,}(?:[A-Z][a-z]{2,})*\d{0,2}$|^[A-Z]+$/.test(name);
  if (!words) return "hash";
  return name.length === 8 ? "unsure" : "none";
}

export const hasHash = (path: string): boolean => guessHash(path) !== "none";

/** The file of the build that answers a path, also for `/`, `about/` and `about`. */
function fileOf(dist: string, path: string): string | undefined {
  const names =
    path === "" || path.endsWith("/")
      ? [`${path}index.html`]
      : [path, `${path}.html`, `${path}/index.html`];
  return names.find((name) => isFile(join(dist, name)));
}

const isFile = (path: string): boolean => existsSync(path) && statSync(path).isFile();

function decoded(path: string): string {
  try {
    return decodeURIComponent(path);
  } catch {
    return path; // A percent sign of the name itself.
  }
}

export interface Report {
  readonly sw: string;
  readonly entries: number;
  readonly totalBytes: number;
  readonly findings: readonly Finding[];
}

export function auditPrecache(
  dist: string,
  swName: string,
  maxTotal: number | undefined,
  base = "/",
): Report {
  const swPath = join(dist, swName);
  if (!isFile(swPath)) throw new InputError(`no service worker at ${swPath} (use --sw)`);
  const source = readFileSync(swPath, "utf8");
  const findings: Finding[] = [];
  const add = (severity: Severity, rule: string, message: string) =>
    findings.push({ severity, rule, message });

  const swHash = guessHash(basename(swName));
  if (swHash !== "none")
    add(
      swHash === "hash" ? "error" : "warn",
      "sw-url",
      `the service worker ${swName} ${swHash === "hash" ? "has" : "may have"} a content hash in its name; its URL must not change between releases`,
    );
  if (/\/\/[#@]\s*sourceMappingURL=/.test(source))
    add("warn", "sw-sourcemap", `${swName} points at a source map; do not deploy maps`);
  const code = source.replaceAll(new RegExp(NOT_CODE, "g"), " ");
  if (/\b__WB_MANIFEST\b/.test(code)) {
    add(
      "error",
      "not-injected",
      "the worker still contains __WB_MANIFEST: the precache list was never injected",
    );
    return { sw: swPath, entries: 0, totalBytes: 0, findings };
  }
  const entries = extractPrecacheList(source);
  if (entries === undefined) {
    add("error", "no-list", "no precache list found in the worker: nothing is available offline");
    return { sw: swPath, entries: 0, totalBytes: 0, findings };
  }

  let total = 0;
  const seen = new Map<string, string | null | undefined>();
  let html = false;
  const origin = "https://app.invalid";
  for (const entry of entries) {
    const url = URL.parse(entry.url, origin);
    // Workbox takes an empty revision for none.
    const revision = entry.revision === "" ? null : entry.revision;
    const key = url?.href ?? entry.url;
    if (!seen.has(key)) seen.set(key, revision);
    else if (seen.get(key) === revision || revision === undefined || seen.get(key) === undefined)
      add(
        "warn",
        "duplicate",
        `${entry.url} is listed twice (a glob pattern and includeAssets or manifest icons both add it)`,
      );
    else
      add(
        "error",
        "duplicate",
        `${entry.url} is listed twice with different revisions; Workbox throws and the worker does not start`,
      );
    if (url === null || url.origin !== origin) {
      add("warn", "unread", `${entry.url} is on another origin; not checked`);
      continue;
    }
    const inBase = url.pathname.startsWith(base) ? url.pathname.slice(base.length) : url.pathname;
    const path = decoded(inBase).replace(/^\//, "");
    if (path.endsWith(".map"))
      add(
        "error",
        "sourcemap",
        `${entry.url}: a source map is precached and served to every visitor`,
      );
    if (revision === undefined)
      add("warn", "unread", `${entry.url}: the code computes its revision; not checked`);
    const hash = guessHash(path);
    if (revision === null && hash !== "hash")
      add(
        hash === "none" ? "error" : "warn",
        "revision",
        hash === "none"
          ? `${entry.url}: revision null but no hash in the name; it will never update`
          : `${entry.url}: revision null, and it cannot be told whether the name carries a hash; without one it will never update`,
      );
    const file = fileOf(dist, path);
    if (file === undefined) {
      if (path.endsWith(".html")) html = true;
      add(
        "error",
        "missing",
        `${entry.url} is listed but not in the build; install fails, or stores what an SPA fallback answers${entry.url.startsWith("/") && base === "/" ? " (an app served under a path: --base)" : ""}`,
      );
      continue;
    }
    if (file.endsWith(".html")) html = true;
    total += statSync(join(dist, file)).size;
  }
  if (!html) add("error", "no-shell", "no HTML file is precached: the app does not start offline");
  if (maxTotal !== undefined && total > maxTotal)
    add(
      "warn",
      "size",
      `precache is ${total} bytes, above --max-total ${maxTotal}; the first install downloads all of it`,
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
    report = auditPrecache(options.dist, options.sw, options.maxTotal, options.base);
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
