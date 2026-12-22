#!/usr/bin/env bun
/**
 * Asks one question about the tests of one file: when the code is made
 * wrong in a small way, does a test fail?
 *
 *   bun mutation-sample.ts --file <source file> --test "<test command>"
 *       [--count 8] [--seed 1] [--timeout 120] [--lines 10-40] [--json] [--dry-run]
 *
 * It makes a small number of single edits to the file, one at a time
 * (`>=` to `>`, `===` to `!==`, `&&` to `||`, `true` to `false`, `+` to
 * `-`, a whole number plus one), runs the test command after each edit and
 * puts the original text back. An edit after which the tests still pass is
 * a survivor: no test notices that mistake.
 *
 * This is a sample, not a mutation score. A few edits picked across the
 * file are enough to tell tests that check behaviour from tests that only
 * run the code. For a full run use a mutation testing tool.
 *
 * --file     the source file to edit. It is restored after every edit and
 *            when the script is interrupted.
 * --test     the command that runs the tests which cover the file. It is
 *            run through `sh -c` in the current folder. Keep it narrow and
 *            fast: it runs once per edit and once before the first one.
 * --count    how many edits to try. Default 8.
 * --seed     picks which edits. The same seed gives the same sample.
 * --timeout  seconds for one run of the test command. Default 120. A run
 *            that times out is inconclusive: the edit may have made an
 *            endless loop, or the machine was slow.
 * --lines    only edit inside this line range, for example the lines a
 *            change added.
 * --dry-run  list the edits that would be made and change nothing.
 *
 * Exit codes:
 *   0  every edit was caught by the tests
 *   1  at least one edit survived (each is listed)
 *   2  input error (missing file, the tests fail before any edit, no place
 *      to edit, bad argument)
 *   3  inconclusive: no survivor, but a run timed out, was ended by a
 *      signal or could not start (status 126, 127 or above 128), or the
 *      tests no longer pass on the restored file, so that no failure
 *      before it says anything about an edit
 *
 * "Caught" means that the test command failed with an ordinary status. The
 * script cannot tell a failed assertion from another failure with the same
 * status; the last run on the restored file finds the causes that stay.
 *
 * What a sample shows: these edits were noticed. It says nothing about an
 * edit that was not tried, so it supports a decision to delete a test and
 * never justifies one alone.
 *
 * Needs only Bun and a shell. A survivor is a question for the author:
 * either a test of that behaviour is missing, or the code at that place
 * does not matter and can go. An edit can also survive because it does not
 * change behaviour (an equivalent edit); say so in the report.
 */

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const USAGE = `Usage: bun mutation-sample.ts --file <source file> --test "<test command>"
           [--count 8] [--seed 1] [--timeout 120] [--lines 10-40] [--json] [--dry-run]

Makes a few single wrong edits to the file and reports which ones the tests miss.

Examples:
  bun mutation-sample.ts --file src/price.ts --test "bun test tests/price.test.ts"
  bun mutation-sample.ts --file src/price.ts --test "bun test tests/price.test.ts" --lines 20-64 --count 12
  bun mutation-sample.ts --file src/price.ts --test "true" --dry-run

Exit codes: 0 every edit caught, 1 survivors, 2 input error, 3 inconclusive
(a timeout, a signal, a command that could not start, or tests that fail on
the restored file).`;

class InputError extends Error {}

interface Site {
  readonly offset: number;
  readonly length: number;
  readonly replacement: string;
  readonly line: number;
}

interface Outcome {
  readonly line: number;
  readonly original: string;
  readonly mutated: string;
  readonly verdict: "caught" | "survived" | "inconclusive";
  /** Why a run says nothing. */
  readonly reason?: string;
}

/** The text with every character but a line break turned into a space. */
function spaces(text: string): string {
  return text.replace(/[^\n]/g, " ");
}

/**
 * Blanks strings, template text, comments and regular expressions, keeping
 * every offset. The marks of a template literal (backtick, `${`, `}`) stay:
 * they decide whether a slash after them divides or starts a regular
 * expression.
 */
function blank(source: string): string {
  let out = "";
  let index = 0;
  const templates: number[] = [];
  const templateText = (): void => {
    let end = index;
    while (end < source.length) {
      const char = source[end];
      if (char === "\\") end += 2;
      else if (char === "`") {
        out += `${spaces(source.slice(index, end))}\``;
        index = end + 1;
        templates.pop();
        return;
      } else if (char === "$" && source[end + 1] === "{") {
        out += `${spaces(source.slice(index, end))}\${`;
        index = end + 2;
        templates[templates.length - 1] = 0;
        return;
      } else end += 1;
    }
    out += spaces(source.slice(index));
    index = source.length;
  };
  while (index < source.length) {
    const char = source.charAt(index);
    const next = source[index + 1];
    // The open brace depth of the innermost template substitution, if inside one.
    const depth = templates.at(-1);
    if (char === "/" && (next === "/" || next === "*")) {
      const close = next === "/" ? source.indexOf("\n", index) : source.indexOf("*/", index + 2);
      const end = close < 0 ? source.length : next === "/" ? close : close + 2;
      out += spaces(source.slice(index, end));
      index = end;
    } else if (char === '"' || char === "'") {
      let end = index + 1;
      while (end < source.length && source[end] !== char && source[end] !== "\n")
        end += source[end] === "\\" ? 2 : 1;
      out += spaces(source.slice(index, end + 1));
      index = end + 1;
    } else if (char === "`") {
      templates.push(0);
      out += char;
      index += 1;
      templateText();
    } else if (char === "{" && depth !== undefined) {
      templates[templates.length - 1] = depth + 1;
      out += char;
      index += 1;
    } else if (char === "}" && depth !== undefined) {
      if (depth === 0) {
        out += char;
        index += 1;
        templateText();
      } else {
        templates[templates.length - 1] = depth - 1;
        out += char;
        index += 1;
      }
    } else if (
      char === "/" &&
      /[=(,:;!&|?{}[\n+\-*%<>~^]$|\b(return|typeof|case|in|of|throw|await)$/.test(
        out.trimEnd() || "\n",
      )
    ) {
      let end = index + 1;
      let inClass = false;
      while (end < source.length && source[end] !== "\n") {
        const at = source[end];
        if (at === "\\") end += 2;
        else {
          if (at === "[") inClass = true;
          else if (at === "]") inClass = false;
          else if (at === "/" && !inClass) break;
          end += 1;
        }
      }
      out += spaces(source.slice(index, end + 1));
      index = end + 1;
    } else {
      out += char;
      index += 1;
    }
  }
  return out;
}

/** Operators are matched with spaces around them, so `=>`, generics and JSX are left alone. */
const EDITS: readonly { readonly pattern: RegExp; readonly replace: (found: string) => string }[] =
  [
    { pattern: /(?<= )>=(?= )/g, replace: () => ">" },
    { pattern: /(?<= )<=(?= )/g, replace: () => "<" },
    { pattern: /(?<= )>(?= )/g, replace: () => ">=" },
    { pattern: /(?<= )<(?= )/g, replace: () => "<=" },
    { pattern: /(?<= )===(?= )/g, replace: () => "!==" },
    { pattern: /(?<= )!==(?= )/g, replace: () => "===" },
    { pattern: /(?<= )&&(?= )/g, replace: () => "||" },
    { pattern: /(?<= )\|\|(?= )/g, replace: () => "&&" },
    { pattern: /(?<= )\+(?= )/g, replace: () => "-" },
    { pattern: /(?<= )-(?= )/g, replace: () => "+" },
    { pattern: /\btrue\b/g, replace: () => "false" },
    { pattern: /\bfalse\b/g, replace: () => "true" },
    {
      pattern: /(?<![\w.$])\d+(?![\w.])/g,
      replace: (found) => String(Number(found.replaceAll("_", "")) + 1),
    },
  ];

/** Lines that hold only types or imports: an edit there changes no behaviour. */
const TYPE_ONLY_LINE =
  /^\s*(import\b|export\s+(type|interface)\b|type\s+\w|interface\s+\w|declare\b|\|\s|readonly\s+\w+\??:)/;

function findSites(source: string, from: number, to: number): Site[] {
  const code = blank(source);
  const lineStarts = [0];
  for (let index = 0; index < source.length; index += 1)
    if (source[index] === "\n") lineStarts.push(index + 1);
  const lineOf = (offset: number): number => {
    let low = 0;
    let high = lineStarts.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      const start = lineStarts[mid];
      if (start !== undefined && start <= offset) low = mid;
      else high = mid - 1;
    }
    return low + 1;
  };
  const lines = source.split("\n");
  const sites: Site[] = [];
  for (const edit of EDITS) {
    for (const match of code.matchAll(edit.pattern)) {
      const line = lineOf(match.index);
      if (line < from || line > to) continue;
      if (TYPE_ONLY_LINE.test(lines[line - 1] ?? "")) continue;
      sites.push({
        offset: match.index,
        length: match[0].length,
        replacement: edit.replace(match[0]),
        line,
      });
    }
  }
  return sites.toSorted((a, b) => a.offset - b.offset);
}

/** A small deterministic generator, so a seed names a sample. */
function generator(seed: number): () => number {
  let state = seed >>> 0 || 1;
  return () => {
    state ^= state << 13;
    state >>>= 0;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    return state / 0x1_0000_0000;
  };
}

/** Picks `count` sites spread over the file: one from each of `count` equal slices. */
function sample(sites: readonly Site[], count: number, seed: number): Site[] {
  if (sites.length <= count) return [...sites];
  const random = generator(seed);
  const picked: Site[] = [];
  for (let slice = 0; slice < count; slice += 1) {
    const start = Math.floor((slice * sites.length) / count);
    const end = Math.floor(((slice + 1) * sites.length) / count);
    const site = sites[start + Math.floor(random() * (end - start))];
    if (site !== undefined) picked.push(site);
  }
  return picked;
}

type Run =
  | { readonly result: "pass" | "fail" }
  | { readonly result: "inconclusive"; readonly reason: string };

const inconclusive = (reason: string): Run => ({ result: "inconclusive", reason });

/** A shell reports a command it cannot run as 126 or 127, and one ended by signal n as 128 + n. */
function runTests(command: string, timeoutSeconds: number): Run {
  const run = spawnSync("sh", ["-c", command], {
    stdio: "ignore",
    timeout: timeoutSeconds * 1000,
    killSignal: "SIGKILL",
  });
  if (run.error !== undefined && "code" in run.error && run.error.code === "ETIMEDOUT")
    return inconclusive(`no result after ${timeoutSeconds} s`);
  if (run.error !== undefined) return inconclusive(run.error.message);
  if (run.status === null) return inconclusive(`ended by ${run.signal ?? "a signal"}`);
  if (run.status === 126 || run.status === 127)
    return inconclusive(`the command could not run (status ${run.status})`);
  if (run.status > 128) return inconclusive(`ended by signal ${run.status - 128}`);
  return { result: run.status === 0 ? "pass" : "fail" };
}

function wholeNumber(text: string | undefined, name: string, least: number): number {
  if (text === undefined || !/^\d+$/.test(text) || Number(text) < least) {
    throw new InputError(`${name} needs a whole number of at least ${least}`);
  }
  return Number(text);
}

function main(): number {
  const argv = process.argv.slice(2);
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(USAGE);
    return 0;
  }
  let file: string | undefined;
  let command: string | undefined;
  let count = 8;
  let seed = 1;
  let timeout = 120;
  let from = 1;
  let to = Number.MAX_SAFE_INTEGER;
  let json = false;
  let dryRun = false;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const value = argv[index + 1];
    if (arg === "--json") json = true;
    else if (arg === "--dry-run") dryRun = true;
    else if (arg === "--file") {
      file = value;
      index += 1;
    } else if (arg === "--test") {
      command = value;
      index += 1;
    } else if (arg === "--count") {
      count = wholeNumber(value, "--count", 1);
      index += 1;
    } else if (arg === "--seed") {
      seed = wholeNumber(value, "--seed", 0);
      index += 1;
    } else if (arg === "--timeout") {
      timeout = wholeNumber(value, "--timeout", 1);
      index += 1;
    } else if (arg === "--lines") {
      const range = /^(\d+)-(\d+)$/.exec(value ?? "");
      if (range === null) throw new InputError("--lines needs a range such as 10-40");
      from = Number(range[1]);
      to = Number(range[2]);
      index += 1;
    } else throw new InputError(`unknown argument ${arg}`);
  }
  if (file === undefined) throw new InputError("--file is required");
  if (command === undefined || command.trim() === "") throw new InputError("--test is required");
  const path = resolve(file);
  if (!existsSync(path)) throw new InputError(`${file} does not exist`);

  const original = readFileSync(path, "utf8");
  const picked = sample(findSites(original, from, to), count, seed);
  if (picked.length === 0)
    throw new InputError(`no place to edit in ${file} within the given lines`);
  const lines = original.split("\n");
  const mutate = (site: Site): string =>
    original.slice(0, site.offset) + site.replacement + original.slice(site.offset + site.length);

  if (dryRun) {
    for (const site of picked) {
      const mutatedLine = (mutate(site).split("\n")[site.line - 1] ?? "").trim();
      console.log(
        `${file}:${site.line}\n  - ${(lines[site.line - 1] ?? "").trim()}\n  + ${mutatedLine}`,
      );
    }
    console.log(`${picked.length} edit(s) would be tried. Nothing was changed.`);
    return 0;
  }

  if (runTests(command, timeout).result !== "pass") {
    throw new InputError(`the test command does not pass before any edit: ${command}`);
  }

  const restore = (): void => writeFileSync(path, original);
  const onSignal = (): void => {
    restore();
    process.exit(130);
  };
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);

  const outcomes: Outcome[] = [];
  try {
    for (const site of picked) {
      const mutated = mutate(site);
      writeFileSync(path, mutated);
      const run = runTests(command, timeout);
      outcomes.push({
        line: site.line,
        original: (lines[site.line - 1] ?? "").trim(),
        mutated: (mutated.split("\n")[site.line - 1] ?? "").trim(),
        ...(run.result === "inconclusive"
          ? { verdict: run.result, reason: run.reason }
          : { verdict: run.result === "pass" ? "survived" : "caught" }),
      });
      restore();
    }
  } finally {
    restore();
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
  }

  const survivors = outcomes.filter((outcome) => outcome.verdict === "survived");
  const open = outcomes.filter((outcome) => outcome.verdict === "inconclusive");
  const passesAgain = runTests(command, timeout).result === "pass";
  if (json) {
    console.log(
      JSON.stringify(
        {
          file,
          command,
          seed,
          tried: outcomes.length,
          survived: survivors.length,
          inconclusive: open.length,
          passesOnRestoredFile: passesAgain,
          outcomes,
        },
        null,
        2,
      ),
    );
  } else {
    for (const outcome of outcomes) {
      const reason = outcome.reason === undefined ? "" : `  ${outcome.reason}`;
      console.log(`${outcome.verdict.toUpperCase().padEnd(12)} ${file}:${outcome.line}${reason}`);
      console.log(`  - ${outcome.original}\n  + ${outcome.mutated}`);
    }
    console.log(
      `${outcomes.length} edit(s) tried, ${survivors.length} survived, ${open.length} inconclusive (seed ${seed})`,
    );
    if (!passesAgain)
      console.log("The tests do not pass on the restored file: no failure above says anything.");
    if (survivors.length > 0) {
      console.log(
        "For each survivor: add the missing check of that behaviour, or remove code that does not matter, or say why the edit changes nothing.",
      );
    }
  }
  if (survivors.length > 0) return 1;
  return open.length === 0 && passesAgain ? 0 : 3;
}

try {
  process.exit(main());
} catch (error) {
  if (error instanceof InputError) {
    console.error(`input error: ${error.message}\n\n${USAGE}`);
    process.exit(2);
  }
  throw error;
}
