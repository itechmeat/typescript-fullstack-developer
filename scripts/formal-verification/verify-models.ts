#!/usr/bin/env bun
/**
 * Runs the model checks of a project and gives each one word:
 * PASS, FAIL or INCONCLUSIVE.
 *
 *   bun verify-models.ts [--root <dir>] [--dir <name>] [--only <protocol>]
 *                        [--timeout <seconds>] [--save-traces] [--json]
 *
 * Layout it reads: <root>/<dir>/<protocol>/checks.json, one folder per
 * protocol (the format is assets/formal-verification/checks.schema.json).
 *
 * Expected words: an invariant PASS, its control FAIL, its witness FAIL.
 * A control or a witness that passes is as bad as an invariant that fails.
 * A deadlock (no execution can take another step) is INCONCLUSIVE: the
 * checker reports it like a counterexample, whatever the invariant says.
 * A check without an answer is run once more, unless it ran out of time.
 *
 * Exit codes:
 *   0  every check has its expected word
 *   1  at least one check has another word (each is named)
 *   2  input error found before the checker started, a "file" outside the
 *      protocol folder and a "main" or a "name" that starts with a hyphen included
 *
 * Needs: Quint installed in the project (`@informalsystems/quint` in
 * node_modules, here or in a folder above) and Java 17 or newer on PATH for the Apalache checker.
 * Checks run one at a time: the checker server uses one fixed port.
 * A folder with a .qnt file and no checks.json is an input error, unless a
 * model of another folder imports from it.
 */

import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";

/** The folder that holds one sub-folder per protocol, unless --dir says otherwise. */
const DEFAULT_DIR = "verification";
/** One check may run this long. A small bounded model answers in seconds; minutes mean the bounds grew. */
const DEFAULT_TIMEOUT_SECONDS = 600;
/** Where a counterexample is saved inside the protocol folder with --save-traces. */
const TRACES_DIR = "traces";
/** The server of a finished check holds the port a moment longer; the next check would connect to it and lose it. */
const PORT_RELEASE_MS = 500;
const OLDEST_JAVA = 17;

const KINDS = ["invariant", "control", "witness"] as const;
type Kind = (typeof KINDS)[number];
type Word = "PASS" | "FAIL" | "INCONCLUSIVE";

const EXPECTED: Record<Kind, Word> = { invariant: "PASS", control: "FAIL", witness: "FAIL" };

interface Check {
  readonly id: string;
  readonly kind: Kind;
  readonly guards?: string;
  readonly file: string;
  readonly main: string;
  readonly name: string;
  readonly maxSteps: number;
}

interface Result {
  readonly protocol: string;
  readonly id: string;
  readonly kind: Kind;
  readonly expected: Word;
  readonly word: Word;
  readonly seconds: number;
  readonly reason?: string;
  readonly trace?: string;
}

class InputError extends Error {}

const USAGE = `Usage: bun verify-models.ts [options]

Runs the model checks listed in <root>/<dir>/<protocol>/checks.json.

  --root <dir>         project root (default: the current directory)
  --dir <name>         folder with one sub-folder per protocol (default: ${DEFAULT_DIR})
  --only <protocol>    run one protocol
  --timeout <seconds>  time limit of one check (default: ${DEFAULT_TIMEOUT_SECONDS})
  --save-traces        save each counterexample to <protocol>/${TRACES_DIR}/<check id>.itf.json
  --json               print the results as JSON
  --help               print this text

Exit codes: 0 every check has its expected word, 1 some check has another, 2 input error.`;

interface Options {
  readonly root: string;
  readonly dir: string;
  readonly only: string | null;
  readonly timeoutSeconds: number;
  readonly saveTraces: boolean;
  readonly json: boolean;
}

function parseArguments(argv: readonly string[]): Options {
  let root = process.cwd();
  let dir = DEFAULT_DIR;
  let only: string | null = null;
  let timeoutSeconds = DEFAULT_TIMEOUT_SECONDS;
  let saveTraces = false;
  let json = false;
  for (let index = 0; index < argv.length; index++) {
    const argument = argv[index];
    const value = (): string => {
      const next = argv[++index];
      if (next === undefined || next.startsWith("--"))
        throw new InputError(`${argument} needs a value`);
      return next;
    };
    if (argument === "--root") root = resolve(value());
    else if (argument === "--dir") dir = value();
    else if (argument === "--only") only = value();
    else if (argument === "--timeout") {
      timeoutSeconds = Number(value());
      if (!Number.isInteger(timeoutSeconds) || timeoutSeconds < 1)
        throw new InputError("--timeout needs whole seconds");
    } else if (argument === "--save-traces") saveTraces = true;
    else if (argument === "--json") json = true;
    else throw new InputError(`unknown argument ${argument}`);
  }
  return { root, dir, only, timeoutSeconds, saveTraces, json };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isKind(value: unknown): value is Kind {
  return KINDS.some((kind) => kind === value);
}

/** A field of a check that must be a non-empty string. */
function requireText(value: unknown, field: string, where: string): string {
  if (typeof value !== "string" || value === "")
    throw new InputError(`${where}: "${field}" is missing`);
  return value;
}

/** A name that Quint gets as the value of an option. With a hyphen in front it could be one itself. */
function requireName(value: unknown, field: string, where: string): string {
  const name = requireText(value, field, where);
  if (name.trimStart().startsWith("-"))
    throw new InputError(`${where}: "${field}" must not start with a hyphen: ${name}`);
  return name;
}

/** Reads and validates one checks.json. Every problem is an input error. */
function readChecks(protocolDir: string, protocol: string): Check[] {
  const path = join(protocolDir, "checks.json");
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new InputError(`${path}: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!isRecord(parsed) || !Array.isArray(parsed.checks) || parsed.checks.length === 0) {
    throw new InputError(`${path}: needs a non-empty "checks" list`);
  }
  const checks: Check[] = [];
  const ids = new Set<string>();
  for (const [position, raw] of parsed.checks.entries()) {
    const where = `${path}: check ${position + 1}`;
    if (!isRecord(raw)) throw new InputError(`${where} is not an object`);
    const { id, kind, guards, maxSteps } = raw;
    if (typeof id !== "string" || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(id)) {
      throw new InputError(`${where}: "id" must be lowercase words joined by hyphens`);
    }
    if (ids.has(id)) throw new InputError(`${where}: id ${id} is used twice`);
    ids.add(id);
    if (!isKind(kind)) {
      throw new InputError(`${where} (${id}): "kind" must be one of ${KINDS.join(", ")}`);
    }
    const file = requireText(raw.file, "file", `${where} (${id})`);
    const mainModule = requireName(raw.main, "main", `${where} (${id})`);
    const name = requireName(raw.name, "name", `${where} (${id})`);
    if (!existsSync(join(protocolDir, file))) {
      throw new InputError(`${where} (${id}): file ${file} does not exist in ${protocol}`);
    }
    // The real paths: `..` and a symbolic link leave the folder alike.
    if (!realpathSync(join(protocolDir, file)).startsWith(`${realpathSync(protocolDir)}${sep}`)) {
      throw new InputError(`${where} (${id}): file ${file} lies outside the folder ${protocol}`);
    }
    if (typeof maxSteps !== "number" || !Number.isInteger(maxSteps) || maxSteps < 1) {
      throw new InputError(`${where} (${id}): "maxSteps" must be a whole number above zero`);
    }
    if (kind === "invariant" && guards !== undefined) {
      throw new InputError(`${where} (${id}): an invariant has no "guards"`);
    }
    if (kind !== "invariant" && typeof guards !== "string") {
      throw new InputError(
        `${where} (${id}): a ${kind} names the invariant it belongs to in "guards"`,
      );
    }
    checks.push({
      id,
      kind,
      ...(typeof guards === "string" ? { guards } : {}),
      file,
      main: mainModule,
      name,
      maxSteps,
    });
  }
  const invariants = checks.filter((check) => check.kind === "invariant");
  for (const check of checks) {
    if (
      check.kind !== "invariant" &&
      !invariants.some((invariant) => invariant.id === check.guards)
    ) {
      throw new InputError(
        `${path}: ${check.id} guards ${check.guards}, which is not an invariant of this file`,
      );
    }
  }
  for (const invariant of invariants) {
    for (const kind of ["control", "witness"] as const) {
      if (!checks.some((check) => check.kind === kind && check.guards === invariant.id)) {
        throw new InputError(`${path}: invariant ${invariant.id} has no ${kind}`);
      }
    }
  }
  return checks;
}

/** The Quint command line entry, looked up in node_modules from the root upwards, as an import is. */
function findQuint(root: string): string {
  for (let folder = root; ; folder = dirname(folder)) {
    const cli = join(folder, "node_modules/@informalsystems/quint/dist/src/cli.js");
    if (existsSync(cli)) return cli;
    if (dirname(folder) === folder) break;
  }
  throw new InputError(
    `Quint is not installed in ${root} or a folder above. Run: bun add -d @informalsystems/quint`,
  );
}

function checkJava(): void {
  const java = spawnSync("java", ["-version"], { encoding: "utf8" });
  if (java.error !== undefined || java.status !== 0) {
    throw new InputError(
      `Java was not found on PATH. The Apalache checker needs Java ${OLDEST_JAVA} or newer.`,
    );
  }
  // "17.0.2", "25", and "1.8.0_392" for Java 8.
  const major = /version "(?:1\.)?(\d+)/.exec(`${java.stderr}${java.stdout}`)?.[1];
  if (major !== undefined && Number(major) < OLDEST_JAVA)
    throw new InputError(`Java ${OLDEST_JAVA} or newer is needed, found ${major}`);
}

/**
 * Drops the creation time that the checker writes into the trace, so a
 * regenerated trace differs in git only when its states differ.
 */
function stabilizeTrace(path: string): void {
  const trace: unknown = JSON.parse(readFileSync(path, "utf8"));
  const meta = isRecord(trace) ? trace["#meta"] : undefined;
  if (isRecord(meta)) delete meta.description;
  writeFileSync(path, `${JSON.stringify(trace, null, 2)}\n`);
}

function runCheck(
  quint: string,
  protocolDir: string,
  protocol: string,
  check: Check,
  options: Options,
  workDir: string,
): Result {
  const expected = EXPECTED[check.kind];
  const args = [
    quint,
    "verify",
    "--verbosity",
    "1",
    // In one word with its option, a value is never read as an option.
    `--main=${check.main}`,
    `--invariant=${check.name}`,
    "--max-steps",
    String(check.maxSteps),
  ];
  let trace: string | undefined;
  if (options.saveTraces && expected === "FAIL") {
    mkdirSync(join(protocolDir, TRACES_DIR), { recursive: true });
    trace = join(protocolDir, TRACES_DIR, `${check.id}.itf.json`);
    rmSync(trace, { force: true });
    args.push("--out-itf", trace);
  }
  args.push(join(protocolDir, check.file));

  const started = Date.now();
  let word: Word = "INCONCLUSIVE";
  let reason = "";
  for (let attempt = 1; attempt <= 2 && word === "INCONCLUSIVE"; attempt++) {
    Bun.sleepSync(PORT_RELEASE_MS);
    // The same runtime that runs this script runs Quint, so no Node is needed under Bun.
    const run = spawnSync(process.execPath, args, {
      // The checker writes its own output folders into the working directory.
      cwd: workDir,
      encoding: "utf8",
      timeout: options.timeoutSeconds * 1000,
      maxBuffer: 64 * 1024 * 1024,
    });
    const output = `${run.stdout ?? ""}\n${run.stderr ?? ""}`;
    if (run.error !== undefined) {
      reason = `the checker did not finish: ${run.error.message}`;
      break;
    }
    if (output.includes("reached a deadlock")) {
      reason =
        "reached a deadlock: no execution can take another step before maxSteps. When the protocol may end, add an action that changes nothing";
      break;
    }
    // The exit code alone is not enough: a wrong module or definition name also exits with 1.
    if (run.status === 0 && output.includes("[ok]")) word = "PASS";
    else if (run.status === 1 && output.includes("[violation]")) word = "FAIL";
    else reason = output.trim() || `exit code ${run.status}`;
  }
  const seconds = Math.round((Date.now() - started) / 100) / 10;
  const base = { protocol, id: check.id, kind: check.kind, expected, seconds, word };
  if (word === "INCONCLUSIVE") {
    // The trace of a deadlock is not the trace of a violation.
    if (trace !== undefined) rmSync(trace, { force: true });
    return { ...base, reason };
  }
  if (word === "PASS" || trace === undefined || !existsSync(trace)) return base;
  stabilizeTrace(trace);
  return { ...base, trace };
}

/** Folders whose models would be left out without a word: no checks.json, or one that lies too deep. */
function refuseUnlisted(base: string, protocols: readonly string[]): void {
  const files = readdirSync(base, { recursive: true, encoding: "utf8" })
    .map((file) => file.split("\\").join("/"))
    .filter((file) => !/(^|\/)(node_modules|_apalache-out|\.[^/]*)\//.test(file));
  const deep = files.find((file) => /\/.+\/checks\.json$/.test(file));
  if (deep !== undefined)
    throw new InputError(`${deep} is not read: checks.json belongs in ${base}/<protocol>`);
  const models = files.filter((file) => file.endsWith(".qnt"));
  for (const model of models) {
    const folder = model.split("/")[0] ?? model;
    if (folder === model || protocols.includes(folder)) continue;
    const isImported = models.some(
      (other) =>
        !other.startsWith(`${folder}/`) &&
        readFileSync(join(base, other), "utf8").includes(`/${folder}/`),
    );
    if (!isImported) throw new InputError(`${folder} has no checks.json in ${base}`);
  }
}

function protocolsOf(options: Options): string[] {
  const base = join(options.root, options.dir);
  if (!existsSync(base) || !statSync(base).isDirectory())
    throw new InputError(`${base} is not a folder`);
  const all = readdirSync(base)
    .filter((name) => existsSync(join(base, name, "checks.json")))
    .toSorted();
  if (options.only !== null) {
    if (!all.includes(options.only))
      throw new InputError(`${options.only} has no checks.json in ${base}`);
    return [options.only];
  }
  refuseUnlisted(base, all);
  if (all.length === 0) throw new InputError(`no protocol folder with a checks.json in ${base}`);
  return all;
}

function main(): number {
  if (process.argv.includes("--help")) {
    console.log(USAGE);
    return 0;
  }
  let options: Options;
  const plan: Array<{ protocol: string; protocolDir: string; checks: Check[] }> = [];
  let quint: string;
  try {
    options = parseArguments(process.argv.slice(2));
    for (const protocol of protocolsOf(options)) {
      const protocolDir = join(options.root, options.dir, protocol);
      plan.push({ protocol, protocolDir, checks: readChecks(protocolDir, protocol) });
    }
    quint = findQuint(options.root);
    checkJava();
  } catch (error) {
    if (!(error instanceof InputError)) throw error;
    console.error(`input error: ${error.message}`);
    return 2;
  }

  const results: Result[] = [];
  const workDir = mkdtempSync(join(tmpdir(), "verify-models-"));
  for (const { protocol, protocolDir, checks } of plan) {
    for (const check of checks) {
      const result = runCheck(quint, protocolDir, protocol, check, options, workDir);
      results.push(result);
      if (!options.json) {
        const verdict =
          result.word === result.expected ? "as expected" : `EXPECTED ${result.expected}`;
        console.log(
          `${result.word.padEnd(12)} ${protocol}/${check.id} (${check.kind}, ${result.seconds}s) ${verdict}`,
        );
        if (result.reason !== undefined) console.log(result.reason.replace(/^/gm, " ".repeat(13)));
      }
    }
  }

  rmSync(workDir, { recursive: true, force: true });

  const unexpected = results.filter((result) => result.word !== result.expected);
  if (options.json) {
    console.log(JSON.stringify({ ok: unexpected.length === 0, results }, null, 2));
  } else if (unexpected.length === 0) {
    console.log(`\nall ${results.length} checks have their expected word`);
  } else {
    console.log(
      `\n${unexpected.length} of ${results.length} checks do not have their expected word:`,
    );
    for (const result of unexpected)
      console.log(`  ${result.protocol}/${result.id}: ${result.word}, expected ${result.expected}`);
  }
  return unexpected.length === 0 ? 0 : 1;
}

process.exit(main());
