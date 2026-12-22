#!/usr/bin/env bun
/**
 * Checks the output of a running program against the rules of the topic
 * observability: every line is one JSON object with the fields the platform
 * reads, no secret is in it, every request left one event, and a failure
 * says why.
 *
 *   bun log-lines-check.ts <file>
 *   bun run start | bun log-lines-check.ts -
 *
 *   --event <name>   the event of a request (default: http.request)
 *   --rules <file>   another list of secret names (default:
 *                    assets/observability/scan-rules.json of the skill)
 *   --json           print the findings as JSON
 *
 * What it reports, per line:
 *   not-json           text, a stack trace, a message of a library
 *   missing-field      no level, time, event, service or release, or a time
 *                      or level that nobody can read
 *   secret-key         a value under the name of a secret that is not redacted
 *   secret-text        a bearer token, a JWT, a private key, a password in an
 *                      address, or an email address inside a text
 *   repeated-request   a second request event with the same request id
 *   raw-path           a request event whose route holds an id or a query
 *   failure-without-error   a request event with outcome failed, no errorCode
 *                      and a status other than 503 and 504
 *
 * The findings never print the secret, only the line number and the field.
 *
 * Exit codes:
 *   0  every line is good
 *   1  findings
 *   2  input error (bad argument, unreadable file, no line at all)
 *
 * Needs: Bun. No other dependency. Reads only.
 */

import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

interface Finding {
  readonly rule: string;
  readonly line: number;
  readonly detail: string;
}

type Line = Readonly<Record<string, unknown>>;

class InputError extends Error {}

const USAGE = `Usage: bun log-lines-check.ts <file | -> [options]

Checks JSON log lines from a file, or from standard input with "-".

  --event <name>  the event of a request (default: http.request)
  --rules <file>  another list of secret names (default: assets/observability/scan-rules.json)
  --json          print the findings as JSON
  --help          print this text

Exit codes: 0 every line is good, 1 findings, 2 input error (also no line at all).`;

const LEVELS = new Set(["trace", "debug", "info", "warn", "error", "fatal"]);
const REQUIRED = ["event", "service", "release"] as const;

const SECRET_TEXT: readonly RegExp[] = [
  /\b(?:Bearer|Basic)\s+(?!\[redacted\])[\w.~+/=-]{8,}/i,
  /\beyJ[\w-]{8,}\.[\w-]+/,
  /-----BEGIN [A-Z ]{0,40}PRIVATE KEY-----/,
  /:\/\/[^\s:/?#@]{0,256}:(?!\[redacted\])[^\s@/]{1,256}@/,
  /[?&](?:[\w-]{0,32}(?:token|secret|password))=(?!\[redacted\])[^&\s]+/i,
  /[\w.+%-]{1,64}@[a-z0-9-]{1,63}\.[a-z]{2,24}\b/i,
];

function parseArgs(argv: readonly string[]) {
  const options = {
    file: undefined as string | undefined,
    event: "http.request",
    rules: join(import.meta.dir, "../../assets/observability/scan-rules.json"),
    json: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    const value = () => {
      const next = argv[++i];
      if (next === undefined || next.startsWith("--")) throw new InputError(`${arg} needs a value`);
      return next;
    };
    if (arg === "--event") options.event = value();
    else if (arg === "--rules") options.rules = resolve(value());
    else if (arg === "--json") options.json = true;
    else if (arg === "--help" || arg === "-h") options.help = true;
    else if (arg !== "-" && arg.startsWith("-")) throw new InputError(`unknown argument: ${arg}`);
    else if (options.file !== undefined) throw new InputError("name one file");
    else options.file = arg;
  }
  return options;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isStringList = (value: unknown): value is readonly string[] =>
  Array.isArray(value) && value.length > 0 && value.every((entry) => typeof entry === "string");

function loadNames(file: string): { secret: readonly string[]; safe: readonly string[] } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new InputError(`cannot read ${file}: ${String(error)}`);
  }
  const { secretNames, safeNames } = isRecord(parsed) ? parsed : {};
  if (!isStringList(secretNames)) throw new InputError(`${file}: no "secretNames" list`);
  return { secret: secretNames, safe: isStringList(safeNames) ? safeNames : [] };
}

async function readInput(file: string | undefined): Promise<string> {
  if (file === undefined) throw new InputError("name a file, or - for standard input");
  try {
    return file === "-" ? await Bun.stdin.text() : readFileSync(file, "utf8");
  } catch (error) {
    throw new InputError(`cannot read ${file}: ${String(error)}`);
  }
}

function parseLine(text: string): Line | undefined {
  try {
    const value: unknown = JSON.parse(text);
    return isRecord(value) ? value : undefined;
  } catch {
    // Not JSON is a finding, not a failure of this program.
    return undefined;
  }
}

/** Calls `visit` with every key and value in the line, at any depth. */
function walk(value: unknown, path: string, visit: (path: string, value: unknown) => void): void {
  if (Array.isArray(value)) {
    value.forEach((item, index) => walk(item, `${path}[${index}]`, visit));
  } else if (isRecord(value)) {
    for (const [key, inner] of Object.entries(value)) {
      const inside = path === "" ? key : `${path}.${key}`;
      visit(inside, inner);
      walk(inner, inside, visit);
    }
  }
}

const lastKey = (path: string): string => /([^.[\]]+)(?:\[\d+\])*$/.exec(path)?.[1] ?? path;

function check(
  lines: readonly { readonly number: number; readonly text: string }[],
  names: { readonly secret: readonly string[]; readonly safe: readonly string[] },
  requestEvent: string,
): Finding[] {
  const findings: Finding[] = [];
  const requests = new Map<string, number>();
  for (const { number, text } of lines) {
    const report = (rule: string, detail: string) => findings.push({ rule, line: number, detail });
    const line = parseLine(text);
    if (line === undefined) {
      report("not-json", `${text.length} characters that are not a JSON object`);
      continue;
    }
    for (const field of REQUIRED) {
      if (typeof line[field] !== "string" || line[field] === "") report("missing-field", field);
    }
    if (typeof line["level"] !== "string" || !LEVELS.has(line["level"]))
      report("missing-field", "level: a word such as info or error");
    if (typeof line["time"] !== "string" || Number.isNaN(Date.parse(line["time"])))
      report("missing-field", "time: ISO 8601 text");

    walk(line, "", (path, value) => {
      const key = lastKey(path)
        .toLowerCase()
        .replaceAll(/[-_\s]/g, "");
      const named = !names.safe.includes(key) && names.secret.some((name) => key.includes(name));
      const says = value !== null && typeof value !== "boolean" && value !== "[redacted]";
      if (named && says) report("secret-key", path);
      else if (typeof value === "string" && SECRET_TEXT.some((pattern) => pattern.test(value)))
        report("secret-text", path);
    });

    if (line["event"] !== requestEvent) continue;
    const { requestId, route, outcome, errorCode, status } = line;
    if (typeof requestId !== "string") report("missing-field", "requestId");
    else if (requests.has(requestId))
      report("repeated-request", `the same request id as line ${requests.get(requestId)}`);
    else requests.set(requestId, number);
    if (typeof route !== "string") report("missing-field", "route");
    else if (/[?#]|\/\d+(?=\/|$)|[0-9a-f]{8}-[0-9a-f]{4}-/i.test(route))
      report("raw-path", "route holds a value; log the pattern of the route");
    // A failed readiness check and a used-up time budget carry no error of the code.
    if (outcome === "failed" && errorCode === undefined && status !== 503 && status !== 504)
      report("failure-without-error", "outcome failed without errorCode");
  }
  return findings;
}

async function main(): Promise<number> {
  try {
    const options = parseArgs(process.argv.slice(2));
    if (options.help) {
      console.log(USAGE);
      return 0;
    }
    const names = loadNames(options.rules);
    const input = await readInput(options.file);
    const lines = input
      .split("\n")
      .map((text, index) => ({ number: index + 1, text }))
      .filter(({ text }) => text.trim() !== "");
    if (lines.length === 0) throw new InputError("no line to check: the program printed nothing");
    const findings = check(lines, names, options.event);
    if (options.json) console.log(JSON.stringify({ lines: lines.length, findings }, null, 2));
    else {
      for (const { rule, line, detail } of findings)
        console.log(`line ${line}  ${rule}  ${detail}`);
      console.log(`${lines.length} lines, ${findings.length} findings`);
    }
    return findings.length > 0 ? 1 : 0;
  } catch (error) {
    if (!(error instanceof InputError)) throw error;
    console.error(`log-lines-check: ${error.message}\n\n${USAGE}`);
    return 2;
  }
}

if (import.meta.main) process.exit(await main());
