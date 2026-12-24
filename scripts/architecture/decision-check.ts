#!/usr/bin/env bun
/**
 * Checks the decision records of a repository: the form, the links between
 * them, that every check a record names exists, and that a script it names runs
 * in the gate. Whether the gate runs the linter or a named test is not checked.
 *
 *   bun decision-check.ts [<folder> | --root <folder>] [--base <git ref>] [--json]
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
 *                     directly or through other scripts ("gate" of architecture.json).
 *                     Followed: bun, npm, pnpm, yarn, run-s and run-p, `pre` and
 *                     `post`. Not counted: after `cd`, with a filter, beside `||`
 *   lint <rule>       a rule that `.oxlintrc.json`, what it extends or one of its
 *                     overrides sets to "error", with its plugin in "plugins"
 *   <path>            a file of the repository, for example a test
 *   none: <reason>    nothing can check it, and why
 *
 * Reported:
 *   bad-name, no-title, no-section, bad-status, bad-date, bad-field
 *   duplicate-number
 *   no-check          an accepted record without a check
 *   missing-check     the script, the rule or the file does not exist
 *   unwired-check     the script exists and the gate never runs it
 *   broken-link       supersedes and superseded-by do not point at each other,
 *                     the status does not fit them, or no accepted record ends the chain
 *   rewritten         with --base: the text of a record that was accepted where
 *                     HEAD left that ref has changed. Write a new record that supersedes it
 *   deleted           with --base: such a record is gone
 *
 * Exit codes:
 *   0  no finding
 *   1  at least one finding
 *   2  input error (no architecture.json, no record, an unknown ref, bad argument)
 *
 * Needs Bun, and Git for --base. It reads files and changes nothing.
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, normalize, resolve } from "node:path";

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

const USAGE = `Usage: bun decision-check.ts [<folder> | --root <folder>] [--base <git ref>] [--json]

Checks the decision records: form, links, and the check each one names.

  --root <folder>  the root of the workspace, also as <folder> (default: the current folder)
  --base <ref>     also refuse changes to the text of records accepted where HEAD left this ref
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

/** A value of the front matter without quotes, and without a comment where no sentence stands. */
function plain(value: string, isSentence: boolean): string {
  const quoted = /^(["'])(.*)\1(\s+#.*)?$/.exec(value)?.[2];
  return quoted ?? (isSentence ? value : value.replace(/(^|\s+)#.*$/, ""));
}

function parse(text: string): Document | undefined {
  const match = /^\uFEFF?---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text.replaceAll("\r\n", "\n"));
  if (match === null) return undefined;
  const [, head = "", body = ""] = match;
  const fields = new Map<string, string>();
  let key = "";
  for (const line of head.split("\n")) {
    if (line.trim() === "" || line.startsWith("#")) continue;
    const item = /^\s*- (.*)$/.exec(line)?.[1];
    const at = line.indexOf(":");
    if (item === undefined && at < 1) return undefined;
    if (item === undefined) key = line.slice(0, at).trim();
    const value = plain((item ?? line.slice(at + 1)).trim(), key === "check");
    const before = item === undefined ? "" : (fields.get(key) ?? "");
    fields.set(key, before === "" ? value.replace(/^\[(.*)\]$/, "$1") : `${before}, ${value}`);
  }
  return { fields, body: body.trim() };
}

const isStatus = (value: string): value is Status => STATUSES.some((status) => status === value);

const isDate = (value: string): boolean => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
};

/** What `bun <name>` runs itself, whatever the scripts say. */
const BUN_COMMANDS =
  /^(add|audit|build|check|create|exec|install|link|outdated|patch|pm|publish|remove|repl|test|unlink|update|upgrade|why|x)$/;
/** With one of these the script of another package runs. */
const ELSEWHERE = /^(--filter|-F|--cwd|-C|--dir|--prefix|--workspaces?|-w|-r|--recursive)(=|$)/;

/** The words after a runner of scripts that name a script; `x:*` names several. */
function namesOf(words: readonly string[]): readonly string[] {
  const at = words.findIndex((word) => /^(bun|npm|pnpm|yarn|npm-run-all|run-s|run-p)$/.test(word));
  const runner = words[at];
  const rest = words.slice(at + 1);
  if (runner === undefined || rest.some((word) => ELSEWHERE.test(word))) return [];
  const named = rest.filter((word) => !word.startsWith("-"));
  const isRun = named[0] === "run" || named[0] === "run-script";
  const [first = "", ...others] = isRun ? named.slice(1) : named;
  if (runner === "bun" && !isRun && BUN_COMMANDS.test(first)) return [];
  if (runner === "npm" && !isRun && !/^(test|start|stop|restart)$/.test(first)) return [];
  const isMany =
    runner.includes("-") || rest.some((word) => /^--(parallel|sequential)$/.test(word));
  return isMany ? [first, ...others] : [first];
}

/** The scripts of the same manifest that a command runs, and whose failure it passes on. */
function calledBy(command: string): string[] {
  const code = command.replace(/("[^"]*"|'[^']*')|(?<=^|\s)#.*$/gm, "$1");
  const parts = code.match(/(?:"[^"]*"|'[^']*'|[^&|;\n"'])+|\|\||&&|[&|;\n"']/g) ?? [];
  let folder = ".";
  return parts.flatMap((part, index) => {
    const text = part.trim();
    const words = (text.match(/"[^"]*"|'[^']*'|[^\s"'()]+/g) ?? []).map((word) =>
      word.replace(/^(["'])(.*)\1$/, "$2"),
    );
    const here = folder;
    if (words[0] === "cd")
      folder = words[1] === "-" ? "." : normalize(join(folder, words[1] ?? ""));
    if (text.endsWith(")")) folder = "."; // the end of `(cd apps/api && ...)`
    const isSwallowed =
      parts[index + 1] === "||" && !/^\s*(exit\s+[1-9]|false\b)/.test(parts[index + 2] ?? "");
    if (here !== "." || isSwallowed || parts[index - 1] === "||") return [];
    if (/^(cd|echo|printf|true|:)$/.test(words[0] ?? "")) return [];
    // `concurrently "bun run a" "bun run b"`: a word that is a command of its own.
    return [...namesOf(words), ...words.filter((word) => /\s/.test(word)).flatMap(calledBy)];
  });
}

/** The scripts that `start` runs, itself included, followed from script to script. */
function reachable(scripts: ReadonlyMap<string, string>, start: string): Set<string> {
  const seen = new Set<string>();
  const queue = [start];
  for (let name = queue.pop(); name !== undefined; name = queue.pop()) {
    const command = scripts.get(name);
    if (command === undefined || seen.has(name)) continue;
    seen.add(name);
    queue.push(`pre${name}`, `post${name}`);
    for (const called of calledBy(command)) {
      const pattern = new Bun.Glob(called.replaceAll(":", "/").replace(/\*+/g, "**"));
      if (!called.includes("*")) queue.push(called);
      else
        queue.push(...[...scripts.keys()].filter((key) => pattern.match(key.replaceAll(":", "/"))));
    }
  }
  return seen;
}

// --- .oxlintrc.json -----------------------------------------------------------

interface Lint {
  /** The rules that are an error somewhere. */
  readonly rules: ReadonlySet<string>;
  readonly plugins: ReadonlySet<string>;
}

const DEFAULT_PLUGINS = ["typescript", "unicorn", "oxc"];
/** A rule of one of these runs only with its plugin; the linter says nothing when it is missing. */
const PLUGINS =
  /^(typescript|unicorn|oxc|react|react-perf|import|jsdoc|jest|vitest|jsx-a11y|nextjs|promise|node|vue)$/;

/** One name for each rule: `no-console` is `eslint/no-console`. */
const ruleName = (name: string): string =>
  name
    .replace(/^eslint\//, "")
    .replace(/^@typescript-eslint\//, "typescript/")
    .replace(/^react-hooks\//, "react/")
    .replace(/^jsx_a11y\//, "jsx-a11y/");

const listOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);

function readLint(path: string, seen = new Set<string>()): Lint {
  const rules = new Set<string>();
  const plugins = new Set<string>();
  if (seen.has(path) || !existsSync(path)) return { rules, plugins };
  seen.add(path);
  const config = readJson(path);
  for (const parent of listOf(config["extends"])) {
    const base = readLint(resolve(dirname(path), String(parent)), seen);
    for (const rule of base.rules) rules.add(rule);
    for (const plugin of base.plugins) plugins.add(plugin);
  }
  const overrides = listOf(config["overrides"]).filter(isRecord);
  for (const part of [config, ...overrides]) {
    for (const plugin of listOf(part["plugins"]))
      plugins.add(ruleName(`${String(plugin)}/`).slice(0, -1));
    const isForAll =
      part === config || listOf(part["files"]).some((glob) => /^(\*\*\/)?\*+$/.test(String(glob)));
    for (const [name, value] of Object.entries(isRecord(part["rules"]) ? part["rules"] : {})) {
      const severity: unknown = Array.isArray(value) ? value[0] : value;
      if (severity === "error" || severity === "deny" || severity === 2) rules.add(ruleName(name));
      else if (isForAll) rules.delete(ruleName(name));
    }
  }
  if (config["plugins"] === undefined) for (const plugin of DEFAULT_PLUGINS) plugins.add(plugin);
  return { rules, plugins };
}

interface Ground {
  readonly root: string;
  readonly scripts: ReadonlyMap<string, string>;
  readonly inGate: ReadonlySet<string>;
  readonly gate: string;
  readonly lint: Lint;
}

function readGround(root: string, gate: string): Ground {
  const { scripts } = readJson(join(root, "package.json"));
  const list = new Map(
    Object.entries(isRecord(scripts) ? scripts : {}).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string",
    ),
  );
  if (!list.has(gate)) throw new InputError(`package.json has no script "${gate}", the gate`);
  return {
    root,
    scripts: list,
    inGate: reachable(list, gate),
    gate,
    lint: readLint(join(root, ".oxlintrc.json")),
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
    const [plugin = ""] = ruleName(rule).split("/");
    if (!ground.lint.rules.has(ruleName(rule)))
      return { kind: "missing-check", detail: `.oxlintrc.json does not set ${rule} to "error"` };
    return PLUGINS.test(plugin) && !ground.lint.plugins.has(plugin)
      ? { kind: "missing-check", detail: `${rule} never runs: "plugins" does not name "${plugin}"` }
      : undefined;
  }
  const path = resolve(ground.root, check);
  const isFile = statSync(path, { throwIfNoEntry: false })?.isFile() === true;
  return isFile && path.startsWith(`${ground.root}/`)
    ? undefined
    : { kind: "missing-check", detail: `"${check}" is no file, no "bun run" and no "lint" rule` };
}

function checkField(ground: Ground, value: string): Omit<Finding, "file">[] {
  if (value === "")
    return [{ kind: "no-check", detail: `name what fails when it is broken, or "none: <reason>"` }];
  if (/^none\b/.test(value))
    return value.replace(/^none:?\s*/, "").length >= REASON_MIN
      ? []
      : [
          {
            kind: "no-check",
            detail: `"none" needs a reason of at least ${REASON_MIN} characters: "none: <why nothing can check it>"`,
          },
        ];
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
  // A heading in an example or in a comment is none.
  const text = body.replace(
    /^ {0,3}(```+|~~~+)[\s\S]*?(?:^ {0,3}\1.*$|$(?![\s\S]))|<!--[\s\S]*?-->/gm,
    (_part, fence?: string) => (fence === undefined ? "" : "code"),
  );
  if (!/^# \S/m.test(text)) problems.push({ kind: "no-title", detail: "has no title" });
  for (const section of SECTIONS) {
    const found = new RegExp(
      `^## ${section}[ \\t]*\\n([\\s\\S]*?)(?=^## |$(?![\\s\\S]))`,
      "m",
    ).exec(text);
    if ((found?.[1] ?? "").trim() === "")
      problems.push({ kind: "no-section", detail: `"## ${section}" is missing or empty` });
  }
  return problems;
}

/** Whether a record is accepted, or replaced by one that is. A ring of records ends nowhere. */
function isInForce(
  number: string,
  records: ReadonlyMap<string, Document>,
  seen: readonly string[] = [],
): boolean {
  const fields = records.get(number)?.fields;
  if (fields?.get("status") !== "superseded") return fields?.get("status") === "accepted";
  if (seen.includes(number)) return false;
  return isInForce(fields.get("superseded-by") ?? "", records, [...seen, number]);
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
  else if (next !== "" && !isInForce(next, records))
    problems.push(`record ${next} is not in force, so no decision replaces this one`);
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

/** The folder of the records at a commit: a change may move it. */
function folderAt(root: string, commit: string, now: string): string {
  const rules = git(root, ["show", `${commit}:./architecture.json`]);
  try {
    const value: unknown = rules.ok ? Bun.JSONC.parse(rules.out) : undefined;
    const folder = isRecord(value) ? value["decisions"] : undefined;
    return typeof folder === "string" ? folder.replace(/\/+$/, "") : now;
  } catch {
    return now;
  }
}

/** Records that were decided where HEAD left `base` and whose text has changed since. */
function historyProblems(root: string, folder: string, base: string): Finding[] {
  const commit = git(root, [
    "rev-parse",
    "--verify",
    "--quiet",
    "--end-of-options",
    `${base}^{commit}`,
  ]);
  if (base.startsWith("-") || !/^[0-9a-f]{40,64}$/.test(commit.out.trim()))
    throw new InputError(`${base} is not a commit of this repository`);
  const shared = git(root, ["merge-base", commit.out.trim(), "HEAD"]);
  if (!shared.ok) throw new InputError(`HEAD and ${base} share no commit here. Fetch the history`);
  const at = shared.out.trim();
  const before = folderAt(root, at, folder);
  const listed = git(root, ["ls-tree", "--name-only", at, `./${before}/`]);
  if (!listed.ok) throw new InputError(`cannot list ${before} at ${base}`);
  return listed.out.split("\n").flatMap((path): Finding[] => {
    const name = path.split("/").at(-1) ?? "";
    if (!NAME.test(name)) return [];
    const file = `${folder}/${name}`;
    const old = parse(git(root, ["show", `${at}:./${before}/${name}`]).out);
    const status = old?.fields.get("status");
    if (old === undefined || (status !== "accepted" && status !== "superseded")) return [];
    if (!existsSync(join(root, file)))
      return [{ kind: "deleted", file, detail: `was ${status} at ${base}. Supersede it` }];
    const now = parse(readFileSync(join(root, file), "utf8"));
    return now?.body === old.body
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
