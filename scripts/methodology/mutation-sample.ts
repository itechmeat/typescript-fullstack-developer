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
 * `-`, a number plus one), runs the test command after each edit and
 * puts the original bytes back. An edit after which the tests still pass is
 * a survivor: no test notices that mistake.
 *
 * Only edits of code that runs are made: the parser of Bun leaves out text,
 * types and edits that do not compile. `<` and `>` are edited only with white
 * space on both sides, because without it they may hold a type argument.
 *
 * This is a sample, not a mutation score. A few edits picked across the
 * file are enough to tell tests that check behaviour from tests that only
 * run the code. For a full run use a mutation testing tool.
 *
 * --file     the source file to edit (TypeScript or JavaScript, with JSX or
 *            without). It is restored after every edit and when SIGINT,
 *            SIGTERM, SIGHUP or SIGQUIT ends the script. SIGKILL cannot be
 *            handled: after it, compare the file with version control.
 * --test     the command that runs the tests which cover the file. It is
 *            run through `sh -c` in the current folder. Keep it narrow and
 *            fast: it runs once per edit and once before the first one.
 * --count    how many edits to try. Default 8.
 * --seed     picks which edits. The same seed gives the same sample.
 * --timeout  seconds for one run of the test command. Default 120. A run
 *            that times out is inconclusive: the edit may have made an
 *            endless loop, or the machine was slow. Every process of the
 *            run is ended with it.
 * --lines    only edit inside this line range, for example the lines a
 *            change added.
 * --dry-run  list the edits that would be made and change nothing.
 *
 * Exit codes:
 *   0  every edit was caught by the tests
 *   1  at least one edit survived (each is listed)
 *   2  input error (a file that is missing, cannot be written or does not
 *      parse, tests that fail before any edit, no place to edit, bad argument)
 *   3  inconclusive: no survivor, but a run timed out, was ended by a
 *      signal or could not start (status 126, 127 or above 128), or the
 *      tests no longer pass on the restored file, so that no failure
 *      before it says anything about an edit
 *   128 + n  ended by signal n; the file is restored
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

import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { accessSync, constants, existsSync, readFileSync, writeFileSync } from "node:fs";
import { constants as system } from "node:os";
import { extname, resolve } from "node:path";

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
  readonly operator: boolean;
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

/** What the parser of Bun makes of a text: the JavaScript without types, or nothing when it does not parse. */
type Compile = (text: string) => string | undefined;

const LOADERS: Readonly<Record<string, "ts" | "tsx" | "jsx">> = {
  ".ts": "ts",
  ".mts": "ts",
  ".cts": "ts",
  ".tsx": "tsx",
  ".js": "jsx",
  ".mjs": "jsx",
  ".cjs": "jsx",
  ".jsx": "jsx",
};

function compiler(file: string): Compile {
  const loader = LOADERS[extname(file)];
  if (loader === undefined) throw new InputError(`${file} is not a TypeScript or JavaScript file`);
  const transpiler = new Bun.Transpiler({
    loader,
    // Only this option lets a decorator stand on a parameter.
    tsconfig: { compilerOptions: { experimentalDecorators: true } },
  });
  return (text) => {
    try {
      return transpiler.transformSync(text);
    } catch {
      return undefined;
    }
  };
}

const EDITS: readonly {
  readonly pattern: RegExp;
  readonly operator: boolean;
  readonly replace: (found: string) => string;
}[] = [
  { pattern: /(?<![<>=])>=(?!=)/g, operator: true, replace: () => ">" },
  { pattern: /(?<!<)<=(?!=)/g, operator: true, replace: () => "<" },
  { pattern: /(?<=\s)>(?=\s)/g, operator: true, replace: () => ">=" },
  { pattern: /(?<=\s)<(?=\s)/g, operator: true, replace: () => "<=" },
  { pattern: /===/g, operator: true, replace: () => "!==" },
  { pattern: /!==/g, operator: true, replace: () => "===" },
  { pattern: /&&(?!=)/g, operator: true, replace: () => "||" },
  { pattern: /\|\|(?!=)/g, operator: true, replace: () => "&&" },
  { pattern: /(?<!\+)\+(?![+=])/g, operator: true, replace: () => "-" },
  { pattern: /(?<!-)-(?![-=])/g, operator: true, replace: () => "+" },
  { pattern: /\btrue\b/g, operator: false, replace: () => "false" },
  { pattern: /\bfalse\b/g, operator: false, replace: () => "true" },
  {
    pattern: /(?<![\w.$])\d+(?:_\d+)*(?:\.\d+(?:_\d+)*)?(?![\w.])/g,
    operator: false,
    replace: (found) => String(Number(found.replaceAll("_", "")) + 1),
  },
];

const edited = (source: string, site: Site, replacement = site.replacement): string =>
  source.slice(0, site.offset) + replacement + source.slice(site.offset + site.length);

/**
 * The parser decides whether a place is code that runs. A lone `#` is an
 * error in code and allowed in strings, comments, patterns and JSX text.
 * `*` fits only where a binary operator stands, so a sign or the end of a
 * tag is left out. An edit of a type gives the same JavaScript as before.
 */
function runs(source: string, before: string, site: Site, compile: Compile): boolean {
  if (compile(edited(source, site, " # ")) !== undefined) return false;
  if (site.operator && compile(edited(source, site, " * ")) === undefined) return false;
  const after = compile(edited(source, site));
  return after !== undefined && after !== before;
}

/** Every place that looks like one to edit; `runs` decides later, because it costs a parse. */
function findSites(source: string, from: number, to: number): Site[] {
  const sites: Site[] = [];
  let start = 0;
  for (const [index, text] of source.split("\n").entries()) {
    const line = index + 1;
    if (line >= from && line <= to) {
      // The line with its break, so that an operator at the end of a line has white space after it.
      const whole = `\n${text}\n`;
      for (const { pattern, operator, replace } of EDITS)
        for (const match of whole.matchAll(pattern))
          sites.push({
            offset: start + match.index - 1,
            length: match[0].length,
            replacement: replace(match[0]),
            operator,
            line,
          });
    }
    start += text.length + 1;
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

/**
 * Picks `count` sites that `fits` accepts, spread over the file: one from
 * each of `count` equal slices, and from the rest where a slice has none.
 */
function sample(
  sites: readonly Site[],
  count: number,
  seed: number,
  fits: (site: Site) => boolean,
): Site[] {
  const random = generator(seed);
  const picked: Site[] = [];
  const rest: Site[] = [];
  for (let slice = 0; slice < count; slice += 1) {
    const start = Math.floor((slice * sites.length) / count);
    const end = Math.floor(((slice + 1) * sites.length) / count);
    const open = sites.slice(start, end);
    while (open.length > 0) {
      const [site] = open.splice(Math.floor(random() * open.length), 1);
      if (site === undefined || !fits(site)) continue;
      picked.push(site);
      break;
    }
    rest.push(...open);
  }
  while (picked.length < count && rest.length > 0) {
    const [site] = rest.splice(Math.floor(random() * rest.length), 1);
    if (site !== undefined && fits(site)) picked.push(site);
  }
  return picked.toSorted((a, b) => a.offset - b.offset);
}

type Run =
  | { readonly result: "pass" | "fail" }
  | { readonly result: "inconclusive"; readonly reason: string };

const inconclusive = (reason: string): Run => ({ result: "inconclusive", reason });

/** The run of the test command that is going on. */
let current: ChildProcess | undefined;

/** Ends the shell and everything it started: the command runs in a process group of its own. */
function endRun(): void {
  if (current?.pid === undefined) return;
  try {
    process.kill(-current.pid, "SIGKILL");
  } catch {
    current.kill("SIGKILL");
  }
}

/** A shell reports a command it cannot run as 126 or 127, and one ended by signal n as 128 + n. */
async function runTests(command: string, timeoutSeconds: number): Promise<Run> {
  const child = spawn("sh", ["-c", command], { stdio: "ignore", detached: true });
  current = child;
  let late = false;
  const timer = setTimeout(
    () => {
      late = true;
      endRun();
    },
    Math.min(timeoutSeconds * 1000, 2 ** 31 - 1),
  );
  const { promise, resolve: settle } = Promise.withResolvers<Run>();
  child.on("error", (error) => settle(inconclusive(error.message)));
  child.on("exit", (status, signal) => {
    if (late) settle(inconclusive(`no result after ${timeoutSeconds} s`));
    else if (status === null) settle(inconclusive(`ended by ${signal ?? "a signal"}`));
    else if (status === 126 || status === 127)
      settle(inconclusive(`the command could not run (status ${status})`));
    else if (status > 128) settle(inconclusive(`ended by signal ${status - 128}`));
    else settle({ result: status === 0 ? "pass" : "fail" });
  });
  const run = await promise;
  clearTimeout(timer);
  current = undefined;
  return run;
}

function wholeNumber(text: string | undefined, name: string, least: number): number {
  if (text === undefined || !/^\d+$/.test(text) || Number(text) < least) {
    throw new InputError(`${name} needs a whole number of at least ${least}`);
  }
  return Number(text);
}

async function main(): Promise<number> {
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

  const bytes = readFileSync(path);
  const original = bytes.toString("utf8");
  if (!Buffer.from(original).equals(bytes)) throw new InputError(`${file} is not valid UTF-8`);
  const compile = compiler(file);
  const before = compile(original);
  if (before === undefined) throw new InputError(`${file} does not parse`);
  const picked = sample(findSites(original, from, to), count, seed, (site) =>
    runs(original, before, site, compile),
  );
  if (picked.length === 0)
    throw new InputError(`no place to edit in ${file} within the given lines`);
  const lines = original.split("\n");

  if (dryRun) {
    for (const site of picked) {
      const mutatedLine = (edited(original, site).split("\n")[site.line - 1] ?? "").trim();
      console.log(
        `${file}:${site.line}\n  - ${(lines[site.line - 1] ?? "").trim()}\n  + ${mutatedLine}`,
      );
    }
    console.log(`${picked.length} edit(s) would be tried. Nothing was changed.`);
    return 0;
  }

  accessSync(path, constants.W_OK);
  let changed = false;
  const restore = (): void => {
    if (changed) writeFileSync(path, bytes);
    changed = false;
  };
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP", "SIGQUIT"] as const)
    process.on(signal, () => {
      endRun();
      restore();
      process.exit(128 + system.signals[signal]);
    });

  if ((await runTests(command, timeout)).result !== "pass") {
    throw new InputError(`the test command does not pass before any edit: ${command}`);
  }

  const outcomes: Outcome[] = [];
  try {
    for (const site of picked) {
      const mutated = edited(original, site);
      changed = true;
      writeFileSync(path, mutated);
      // One edit at a time: they share the file.
      const run = await runTests(command, timeout);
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
  }

  const survivors = outcomes.filter((outcome) => outcome.verdict === "survived");
  const open = outcomes.filter((outcome) => outcome.verdict === "inconclusive");
  const passesAgain = (await runTests(command, timeout)).result === "pass";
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
  process.exit(await main());
} catch (error) {
  if (error instanceof InputError) {
    console.error(`input error: ${error.message}\n\n${USAGE}`);
    process.exit(2);
  }
  // The file system refused: a folder, no permission, a full disk.
  if (error instanceof Error && "syscall" in error) {
    console.error(`input error: ${error.message}`);
    process.exit(2);
  }
  throw error;
}
