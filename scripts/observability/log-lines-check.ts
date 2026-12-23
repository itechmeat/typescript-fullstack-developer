#!/usr/bin/env bun
/**
 * Checks the output of a running program against the rules of the topic
 * observability: every line is one JSON object with the fields the platform
 * reads, no secret is in it, no request left two events, and a failure says
 * why. It prints how many request events it saw: a request without an event
 * leaves nothing to find here.
 *
 *   bun log-lines-check.ts <file>
 *   bun run start | bun log-lines-check.ts -
 *
 *   --event <name>   the event of a request (default: http.request); a name
 *                    given here that no line has is an input error
 *   --rules <file>   another list of secret names (default:
 *                    assets/observability/scan-rules.json of the skill)
 *   --json           print the findings as JSON
 *
 * What it reports, per line:
 *   not-json           text, a stack trace, a message of a library
 *   missing-field      no level, time, event, service or release, a time that
 *                      is not ISO 8601 with a zone, or an unknown level
 *   too-deep           more than 64 levels; what is below was not read
 *   secret-key         a value under the name of a secret that is not redacted.
 *                      [redacted] in any case, only *, an empty text, true,
 *                      false and null are fine
 *   secret-text        a bearer token, a JWT, a private key, a password in an
 *                      address, or an email address, inside a text
 *   repeated-request   a second request event with the same request id
 *   raw-path           a request event whose route holds a number, a UUID, a
 *                      generated id of 16 or more characters, or a query. A
 *                      shorter id such as note_8f3k is not told from a word
 *   failure-without-error   a request event with outcome failed, no errorCode
 *                      and a status other than 503 and 504
 *
 * The findings never print the secret, only the line number and the field.
 *
 * Exit codes:
 *   0  every line is good
 *   1  findings
 *   2  input error (bad argument, unreadable file, no line at all, no line
 *      with the event named by --event)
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

Exit codes: 0 every line is good, 1 findings, 2 input error (also no line at
all, or none with the event named by --event).`;

const LEVELS = new Set(["trace", "debug", "info", "warn", "error", "fatal"]);
const REQUIRED = ["event", "service", "release"] as const;

const MAX_DEPTH = 64;
const ISO_TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:?\d\d)$/;

const SECRET_TEXT: readonly RegExp[] = [
  // Not the words of a sentence: "bearer authentication", "basic settings are".
  /\b(?:Bearer|Basic)\s+(?!\[redacted\]|(?:authenticat|authori[sz]|credential)[a-z]*\b|[a-z]{8,19}\s+[a-z])[\w.~+/=-]{8,}/i,
  /\beyJ[\w-]{8,}\.[\w-]+/,
  /-----BEGIN [A-Z ]{0,40}PRIVATE KEY(?: BLOCK)?-----/,
  // Up to the last @: a password may hold one. `:3000/` is a port.
  /:\/\/[^\s:/?#@]{0,256}:(?!\[redacted\]|\d{1,5}[/?#])\S{1,256}@/,
  /[?&](?:[\w-]{0,32}(?:token|secret|password))=(?!\[redacted\])[^&\s]+/i,
];
const EMAIL = /([\w.+%-]{1,64})@(?:[a-z0-9-]{1,63}\.){1,8}([a-z]{2,24})\b(:?)/gi;
const FILE_ENDING = /^(?:[cm]?[jt]s|[jt]sx|css|png|jpe?g|webp|avif|svg|gif)$/i;

/** `render@main.min.js` is a frame of a stack, `logo@2x.png` a file, `git@host:` a repository. */
const hasEmail = (text: string): boolean =>
  [...text.matchAll(EMAIL)].some(
    ([, name, ending = "", colon]) =>
      !FILE_ENDING.test(ending) && !(name === "git" && colon === ":"),
  );

function parseArgs(argv: readonly string[]) {
  const options = {
    file: undefined as string | undefined,
    event: undefined as string | undefined,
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

interface Names {
  readonly secret: readonly string[];
  /** Secret only as the whole key, such as `pin`. */
  readonly whole: readonly string[];
  readonly safe: readonly string[];
}

function loadNames(file: string): Names {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new InputError(`cannot read ${file}: ${String(error)}`);
  }
  const { secretNames, secretWholeNames, safeNames } = isRecord(parsed) ? parsed : {};
  if (!isStringList(secretNames)) throw new InputError(`${file}: no "secretNames" list`);
  return {
    secret: secretNames,
    whole: isStringList(secretWholeNames) ? secretWholeNames : [],
    safe: isStringList(safeNames) ? safeNames : [],
  };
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

/** Does a value under the name of a secret still say something? A list and an object by what is in them. */
function says(value: unknown, depth = 0): boolean {
  if (typeof value === "string") return !/^(?:\[?redacted\]?|\**)$/i.test(value.trim());
  if (typeof value !== "object" || value === null) return typeof value === "number";
  return depth > MAX_DEPTH || Object.values(value).some((inner) => says(inner, depth + 1));
}

function isSecretName(key: string, names: Names): boolean {
  const plain = key.toLowerCase().replaceAll(/[-_.\s]/g, "");
  if (names.safe.includes(plain)) return false;
  return names.whole.includes(plain) || names.secret.some((name) => plain.includes(name));
}

/** Reports what must not be in the line, at any depth. */
function walk(
  value: unknown,
  path: string,
  depth: number,
  names: Names,
  report: (rule: string, detail: string) => void,
): void {
  if (typeof value === "string") {
    if (SECRET_TEXT.some((pattern) => pattern.test(value)) || hasEmail(value))
      report("secret-text", path);
  } else if (typeof value === "object" && value !== null) {
    if (depth > MAX_DEPTH) {
      report("too-deep", `more than ${MAX_DEPTH} levels`);
      return;
    }
    for (const [key, inner] of Object.entries(value)) {
      const inList = Array.isArray(value);
      const inside = inList ? `${path}[${key}]` : path === "" ? key : `${path}.${key}`;
      if (inList || !isSecretName(key, names)) walk(inner, inside, depth + 1, names, report);
      else if (says(inner)) report("secret-key", inside);
    }
  }
}

const isBlank = (value: unknown): boolean => typeof value !== "string" || value.trim() === "";

/** A number, a UUID, or a long segment whose digits are spread as in a generated id. */
function holdsValue(route: string): boolean {
  // The `?` of `/:lang?` makes a parameter optional.
  const pattern = route.replaceAll(/(:\w+(?:\{[^}]*\})?)\?/g, "$1");
  if (/[?#]|\/\d+(?=\/|$|\.[a-z])|[0-9a-f]{8}-[0-9a-f]{4}-/i.test(pattern)) return true;
  return pattern
    .split("/")
    .some(
      (part) => /^[\w-]{16,}$/.test(part) && /\d[^\d]+\d/.test(part) && /(?:\d\D*){3}/.test(part),
    );
}

function check(
  lines: readonly { readonly number: number; readonly text: string }[],
  names: Names,
  requestEvent: string,
): { readonly findings: readonly Finding[]; readonly requestEvents: number } {
  const findings: Finding[] = [];
  let requestEvents = 0;
  const requests = new Map<string, number>();
  for (const { number, text } of lines) {
    const report = (rule: string, detail: string) => findings.push({ rule, line: number, detail });
    const line = parseLine(text);
    if (line === undefined) {
      report("not-json", `${text.length} characters that are not a JSON object`);
      continue;
    }
    for (const field of REQUIRED) {
      if (isBlank(line[field])) report("missing-field", field);
    }
    if (typeof line["level"] !== "string" || !LEVELS.has(line["level"]))
      report("missing-field", "level: a word such as info or error");
    const { time } = line;
    if (typeof time !== "string" || !ISO_TIME.test(time) || Number.isNaN(Date.parse(time)))
      report("missing-field", "time: ISO 8601 text with a zone");

    walk(line, "", 0, names, report);

    if (line["event"] !== requestEvent) continue;
    requestEvents += 1;
    const { requestId, route, outcome, errorCode, status } = line;
    if (typeof requestId !== "string") report("missing-field", "requestId");
    else if (requests.has(requestId))
      report("repeated-request", `the same request id as line ${requests.get(requestId)}`);
    else requests.set(requestId, number);
    if (typeof route !== "string") report("missing-field", "route");
    else if (holdsValue(route))
      report("raw-path", "route holds a value; log the pattern of the route");
    // A failed readiness check and a used-up time budget carry no error of the code.
    if (outcome === "failed" && isBlank(errorCode) && status !== 503 && status !== 504)
      report("failure-without-error", "outcome failed without errorCode");
  }
  return { findings, requestEvents };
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
    const { event = "http.request" } = options;
    const { findings, requestEvents } = check(lines, names, event);
    if (options.event !== undefined && requestEvents === 0)
      throw new InputError(`no line has the event "${event}"`);
    if (options.json)
      console.log(JSON.stringify({ lines: lines.length, requestEvents, findings }, null, 2));
    else {
      for (const { rule, line, detail } of findings)
        console.log(`line ${line}  ${rule}  ${detail}`);
      console.log(
        `${lines.length} lines, ${requestEvents} request events, ${findings.length} findings`,
      );
    }
    return findings.length > 0 ? 1 : 0;
  } catch (error) {
    if (!(error instanceof InputError)) throw error;
    console.error(`log-lines-check: ${error.message}\n\n${USAGE}`);
    return 2;
  }
}

if (import.meta.main) process.exit(await main());
