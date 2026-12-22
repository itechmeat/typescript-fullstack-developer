#!/usr/bin/env bun
/**
 * Checks the decision records of a repository: the form, the links between
 * them, and that every check a record names exists and runs in the gate.
 *
 *   bun decision-check.ts [--root <folder>] [--base <git ref>] [--json]
 *
 * A record is `NNNN-short-title.md` in the folder "decisions" of
 * architecture.json, with front matter (templates/architecture/decision-record.md):
 *   status         proposed, accepted, rejected or superseded
 *   date           YYYY-MM-DD, the day of the status
 *   check          what fails when the decision is broken, or why nothing can
 *   supersedes     the number of the record this one replaces (optional)
 *   superseded-by  the number of the record that replaces this one (optional)
 *
 * `check` is one of these, several separated by a comma:
 *   bun run <script>  a script of the root package.json that the gate runs,
 *                     directly or through other scripts ("gate" of architecture.json)
 *   lint <rule>       a rule that `.oxlintrc.json` sets to "error"
 *   <path>            a file, for example a test
 *   none: <reason>    nothing can check it, and why
 *
 * Reported:
 *   bad-name, no-title, no-section, bad-status, bad-date, bad-field
 *   duplicate-number
 *   no-check          an accepted record without a check
 *   missing-check     the script, the rule or the file does not exist
 *   unwired-check     the script exists and the gate never runs it
 *   broken-link       supersedes and superseded-by do not point at each other,
 *                     or the status does not fit them
 *   rewritten         with --base: the text of a record that was accepted there
 *                     has changed. Write a new record that supersedes it
 *   deleted           with --base: such a record is gone
 *
 * Exit codes:
 *   0  no finding
 *   1  at least one finding
 *   2  input error (no architecture.json, no record, an unknown ref, bad argument)
 *
 * Needs Bun, and Git for --base. It reads files and changes nothing.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import {
  InputError,
  isRecord,
  printFindings,
  readArchitecture,
  readArgs,
  readJson,
  readRoot,
  runScript,
  type Finding,
} from "./source.ts";

const USAGE = `Usage: bun decision-check.ts [--root <folder>] [--base <git ref>] [--json]

Checks the decision records: form, links, and the check each one names.

  --root <folder>  the root of the workspace (default: the current folder)
  --base <ref>     also refuse changes to the text of records accepted at this ref
  --json           print the findings as JSON
  --help           print this text

Exit codes: 0 no finding, 1 findings, 2 input error.`;

const STATUSES = ["proposed", "accepted", "rejected", "superseded"] as const;
type Status = (typeof STATUSES)[number];
const FIELDS = new Set(["status", "date", "check", "supersedes", "superseded-by"]);
const SECTIONS = ["Context", "Decision", "Consequences"] as const;
const NAME = /^(\d{4})-[a-z0-9]+(-[a-z0-9]+)*\.md$/;
/** Files of the folder that are no records. */
const NOT_RECORDS = new Set(["README.md"]);
const REASON_MIN = 10;

interface Document {
  readonly fields: ReadonlyMap<string, string>;
  readonly body: string;
}

function parse(text: string): Document | undefined {
  const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text.replaceAll("\r\n", "\n"));
  if (match === null) return undefined;
  const [, head = "", body = ""] = match;
  const fields = new Map<string, string>();
  for (const line of head.split("\n")) {
    if (line.trim() === "" || line.startsWith("#")) continue;
    const at = line.indexOf(":");
    if (at < 1) return undefined;
    fields.set(
      line.slice(0, at).trim(),
      line
        .slice(at + 1)
        .trim()
        .replace(/^"(.*)"$/, "$1"),
    );
  }
  return { fields, body: body.trim() };
}

const isStatus = (value: string): value is Status => STATUSES.some((status) => status === value);

const isDate = (value: string): boolean => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
};

/** The scripts that `start` runs, itself included, followed through `bun run`. */
function reachable(scripts: ReadonlyMap<string, string>, start: string): Set<string> {
  const seen = new Set<string>();
  const queue = [start];
  for (let name = queue.pop(); name !== undefined; name = queue.pop()) {
    const command = scripts.get(name);
    if (command === undefined || seen.has(name)) continue;
    seen.add(name);
    for (const [, flags = "", next = ""] of command.matchAll(
      /\bbun run((?:\s+--?[\w-]+)*)\s+([\w:.-]+)/g,
    ))
      // With a filter or another folder the scripts of packages run, not those of the root.
      if (!/\s(--filter|-F|--cwd)\b/.test(flags)) queue.push(next);
  }
  return seen;
}

interface Ground {
  readonly root: string;
  readonly scripts: ReadonlyMap<string, string>;
  readonly inGate: ReadonlySet<string>;
  readonly gate: string;
  readonly rules: ReadonlyMap<string, unknown>;
}

function readGround(root: string, gate: string): Ground {
  const { scripts } = readJson(join(root, "package.json"));
  const list = new Map(
    Object.entries(isRecord(scripts) ? scripts : {}).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string",
    ),
  );
  if (!list.has(gate)) throw new InputError(`package.json has no script "${gate}", the gate`);
  const lint = join(root, ".oxlintrc.json");
  const rules = existsSync(lint) ? readJson(lint)["rules"] : undefined;
  return {
    root,
    scripts: list,
    inGate: reachable(list, gate),
    gate,
    rules: new Map(Object.entries(isRecord(rules) ? rules : {})),
  };
}

/** What is wrong with one named check, or undefined. */
function checkProblem(ground: Ground, check: string): Omit<Finding, "file"> | undefined {
  const script = /^bun run ([\w:.-]+)$/.exec(check)?.[1];
  if (script !== undefined) {
    if (!ground.scripts.has(script))
      return { kind: "missing-check", detail: `package.json has no script "${script}"` };
    if (!ground.inGate.has(script))
      return { kind: "unwired-check", detail: `"${ground.gate}" never runs "${script}"` };
    return undefined;
  }
  const rule = /^lint (\S+)$/.exec(check)?.[1];
  if (rule !== undefined) {
    const value = ground.rules.get(rule);
    const severity: unknown = Array.isArray(value) ? value[0] : value;
    return severity === "error"
      ? undefined
      : { kind: "missing-check", detail: `.oxlintrc.json does not set ${rule} to "error"` };
  }
  return existsSync(join(ground.root, check))
    ? undefined
    : { kind: "missing-check", detail: `${check} is no file, no "bun run" and no "lint" rule` };
}

function checkField(ground: Ground, value: string): Omit<Finding, "file">[] {
  if (value === "")
    return [{ kind: "no-check", detail: `name what fails when it is broken, or "none: <reason>"` }];
  if (/^none\b/.test(value))
    return value.replace(/^none:?\s*/, "").length >= REASON_MIN
      ? []
      : [{ kind: "no-check", detail: `"none" needs a reason: "none: <why nothing can check it>"` }];
  return value.split(",").flatMap((part) => checkProblem(ground, part.trim()) ?? []);
}

function formProblems({ fields, body }: Document): Omit<Finding, "file">[] {
  const problems: Omit<Finding, "file">[] = [];
  const status = fields.get("status") ?? "";
  const date = fields.get("date") ?? "";
  if (!isStatus(status))
    problems.push({ kind: "bad-status", detail: `"${status}" is not ${STATUSES.join(", ")}` });
  if (!isDate(date)) problems.push({ kind: "bad-date", detail: `"${date}" is not YYYY-MM-DD` });
  for (const key of fields.keys())
    if (!FIELDS.has(key)) problems.push({ kind: "bad-field", detail: `unknown field "${key}"` });
  if (!/^# \S/m.test(body)) problems.push({ kind: "no-title", detail: "has no title" });
  for (const section of SECTIONS) {
    const text = new RegExp(`^## ${section}\\n([\\s\\S]*?)(?=^## |$(?![\\s\\S]))`, "m").exec(body);
    if ((text?.[1] ?? "").trim() === "")
      problems.push({ kind: "no-section", detail: `"## ${section}" is missing or empty` });
  }
  return problems;
}

function linkProblems(
  number: string,
  { fields }: Document,
  records: ReadonlyMap<string, Document>,
): string[] {
  const problems: string[] = [];
  const next = fields.get("superseded-by") ?? "";
  const previous = fields.get("supersedes") ?? "";
  if ((fields.get("status") === "superseded") !== (next !== ""))
    problems.push(`status superseded and "superseded-by" belong together`);
  if (next !== "" && records.get(next)?.fields.get("supersedes") !== number)
    problems.push(`record ${next} does not say "supersedes: ${number}"`);
  // A proposal may name what it would replace; the old record changes when it is accepted.
  const isDecided = fields.get("status") === "accepted" || fields.get("status") === "superseded";
  if (previous !== "" && !records.has(previous)) problems.push(`there is no record ${previous}`);
  else if (
    previous !== "" &&
    isDecided &&
    records.get(previous)?.fields.get("superseded-by") !== number
  )
    problems.push(`record ${previous} does not say "superseded-by: ${number}"`);
  return problems;
}

function git(
  root: string,
  args: readonly string[],
): { readonly ok: boolean; readonly out: string } {
  const result = Bun.spawnSync(["git", "-C", root, ...args], { stdout: "pipe", stderr: "pipe" });
  return { ok: result.exitCode === 0, out: result.stdout.toString() };
}

/** Records that were decided at `base` and whose text has changed since. */
function historyProblems(root: string, folder: string, base: string): Finding[] {
  const commit = git(root, ["rev-parse", "--verify", "--quiet", `${base}^{commit}`]);
  if (!commit.ok) throw new InputError(`${base} is not a commit of this repository`);
  const at = commit.out.trim();
  const listed = git(root, ["ls-tree", "--name-only", at, `./${folder}/`]);
  if (!listed.ok) throw new InputError(`cannot list ${folder} at ${base}`);
  return listed.out.split("\n").flatMap((path): Finding[] => {
    const name = path.split("/").at(-1) ?? "";
    if (!NAME.test(name)) return [];
    const file = `${folder}/${name}`;
    const before = parse(git(root, ["show", `${at}:./${file}`]).out);
    const status = before?.fields.get("status");
    if (before === undefined || (status !== "accepted" && status !== "superseded")) return [];
    if (!existsSync(join(root, file)))
      return [{ kind: "deleted", file, detail: `was ${status} at ${base}. Supersede it` }];
    const now = parse(readFileSync(join(root, file), "utf8"));
    return now?.body === before.body
      ? []
      : [
          {
            kind: "rewritten",
            file,
            detail: `its text was ${status} at ${base}. Write a new record that supersedes it`,
          },
        ];
  });
}

runScript(USAGE, (argv) => {
  const args = readArgs(argv, ["--root", "--base"], ["--json"]);
  const root = readRoot(args.value("--root"));
  const { decisions, gate } = readArchitecture(root);
  if (decisions === undefined)
    throw new InputError(`architecture.json names no "decisions" folder`);
  const folder = decisions.replace(/\/+$/, "");
  if (!existsSync(join(root, folder))) throw new InputError(`${folder} does not exist`);
  const names = readdirSync(join(root, folder))
    .filter((name) => name.endsWith(".md") && !NOT_RECORDS.has(name))
    .toSorted();
  if (names.length === 0) throw new InputError(`${folder} holds no record`);

  const ground = readGround(root, gate);
  const findings: Finding[] = [];
  const records = new Map<string, Document>();
  const files = new Map<string, string>();
  for (const name of names) {
    const file = `${folder}/${name}`;
    const number = NAME.exec(name)?.[1];
    const record = parse(readFileSync(join(root, file), "utf8"));
    if (number === undefined) {
      findings.push({ kind: "bad-name", file, detail: `is not NNNN-short-title.md` });
      continue;
    }
    if (record === undefined) {
      findings.push({ kind: "bad-field", file, detail: "has no readable front matter" });
      continue;
    }
    if (records.has(number)) {
      findings.push({
        kind: "duplicate-number",
        file,
        detail: `${files.get(number)} has the same number`,
      });
      continue;
    }
    records.set(number, record);
    files.set(number, file);
  }
  for (const [number, record] of records) {
    const file = files.get(number) ?? "";
    const problems = formProblems(record);
    // A proposal may name a check that is not written yet; a replaced record needs none.
    if (record.fields.get("status") === "accepted")
      problems.push(...checkField(ground, record.fields.get("check") ?? ""));
    findings.push(
      ...problems.map((problem) => ({ ...problem, file })),
      ...linkProblems(number, record, records).map((detail) => ({
        kind: "broken-link",
        file,
        detail,
      })),
    );
  }
  const base = args.value("--base");
  if (base !== undefined) findings.push(...historyProblems(root, folder, base));

  if (args.has("--json")) console.log(JSON.stringify({ records: names.length, findings }, null, 2));
  else {
    console.log(`${names.length} record(s) in ${folder}`);
    printFindings(findings);
    console.log(findings.length === 0 ? "ok: no finding" : `${findings.length} finding(s)`);
  }
  return findings.length === 0 ? 0 : 1;
});
