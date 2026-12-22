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
 *
 * Exit codes:
 *   0  every check has its expected word
 *   1  at least one check has another word (each is named)
 *   2  input error found before the checker started
 *
 * Needs: Quint installed in the project (`@informalsystems/quint` in
 * node_modules) and Java 17 or newer on PATH for the Apalache checker.
 * Checks run one at a time: the checker server uses one fixed port.
 */

import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

/** The folder that holds one sub-folder per protocol, unless --dir says otherwise. */
const DEFAULT_DIR = "verification";
/** One check may run this long. A small bounded model answers in seconds; minutes mean the bounds grew. */
const DEFAULT_TIMEOUT_SECONDS = 600;
/** Where a counterexample is saved inside the protocol folder with --save-traces. */
const TRACES_DIR = "traces";
/** How many trailing output lines explain an INCONCLUSIVE check. */
const REASON_LINES = 6;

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
    const mainModule = requireText(raw.main, "main", `${where} (${id})`);
    const name = requireText(raw.name, "name", `${where} (${id})`);
    if (!existsSync(join(protocolDir, file))) {
      throw new InputError(`${where} (${id}): file ${file} does not exist in ${protocol}`);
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

/** The Quint command line entry of the project, or an input error that says how to install it. */
function findQuint(root: string): string {
  const cli = join(root, "node_modules", "@informalsystems", "quint", "dist", "src", "cli.js");
  if (!existsSync(cli)) {
    throw new InputError(
      `Quint is not installed in ${root}. Run: bun add -d @informalsystems/quint`,
    );
  }
  return cli;
}

function checkJava(): void {
  const java = spawnSync("java", ["-version"], { encoding: "utf8" });
  if (java.error !== undefined || java.status !== 0) {
    throw new InputError(
      "Java was not found on PATH. The Apalache checker needs Java 17 or newer.",
    );
  }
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
    "--main",
    check.main,
    "--invariant",
    check.name,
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
  // The same runtime that runs this script runs Quint, so no Node is needed under Bun.
  const run = spawnSync(process.execPath, args, {
    // The checker writes its own output folders into the working directory.
    cwd: workDir,
    encoding: "utf8",
    timeout: options.timeoutSeconds * 1000,
    maxBuffer: 64 * 1024 * 1024,
  });
  const seconds = Math.round((Date.now() - started) / 100) / 10;
  const output = `${run.stdout ?? ""}\n${run.stderr ?? ""}`;
  const base = { protocol, id: check.id, kind: check.kind, expected, seconds };

  // The exit code alone is not enough: a wrong module or definition name also exits with 1.
  if (run.status === 0 && output.includes("[ok]")) return { ...base, word: "PASS" };
  if (run.status === 1 && output.includes("[violation]")) {
    if (trace === undefined || !existsSync(trace)) return { ...base, word: "FAIL" };
    stabilizeTrace(trace);
    return { ...base, word: "FAIL", trace };
  }
  const lines = output.split("\n").filter((line) => line.trim() !== "");
  const reason =
    run.error !== undefined
      ? `the checker did not finish: ${run.error.message}`
      : lines.slice(-REASON_LINES).join(" | ") || `exit code ${run.status}`;
  return { ...base, word: "INCONCLUSIVE", reason };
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
        if (result.reason !== undefined) console.log(`             ${result.reason}`);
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
