#!/usr/bin/env bun
/**
 * For maintainers of the skill: checks a finished work by a program where a judge would have to
 * guess. A task has such a check when its card has items with "by": "script".
 *
 *   bun maintenance/check-work.ts <folder> <task> --tools <folder> [--cache <folder>]
 *   bun maintenance/check-work.ts --known --tools <folder> [--only <tasks>] [--jobs <n>]
 *
 * The first form prints the verdict in the form of a judge. The check in
 * maintenance/checks/<task>.ts looks at the work only from outside: it starts the server on a
 * filled database, sends requests and opens the built client in a browser.
 *
 * --known   checks the checks: maintenance/checks/known/<task>/right is a right work and has to
 *           pass every item, and each fault of faults.json put into it has to fail the items that
 *           it names and no other.
 * --tools   a folder with playwright-core in its node_modules, the same as for the judges.
 * --cache   a cache of Bun to begin with. Each install gets a copy of it, else an empty one.
 * --jobs    how many known works at the same time, by default 3.
 *
 * The code of a work was written by an agent, so it runs on a copy in the sandbox of
 * maintenance/sandbox.ts, on Linux and on macOS. Only the install has the network. Each of the two
 * steps gets a sandbox of its own, so an install script of the work cannot change what checks it. The
 * check starts in the home and not in the work, whose bunfig.toml could load a program into it, and gets
 * the real paths of its programs, because a work can exchange the links in the home. A work made to
 * deceive can still exchange there the links to Bun, Node.js and the browser that the check starts later.
 *
 * Exit codes:
 *   0  the verdict is printed, or every known work was judged as it should be
 *   1  the check did not come to its end, or a known work was judged wrong. When the copy of the work
 *      could not be taken out of the sandbox, the error names the folder where it lies
 *   2  input error: an unknown task or system, a missing folder or program
 *   129, 130, 143  ended by SIGHUP, SIGINT or SIGTERM
 */
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve, sep } from "node:path";

import { installOf } from "./eval-agent.ts";
import { inParallel, InputError, record, scenarios, startOf, text } from "./run-evals.ts";
import { exitOnSignal, inSandbox, systemOf } from "./sandbox.ts";
import type { Box } from "./sandbox.ts";
import { cards } from "./score-evals.ts";
import type { Card } from "./score-evals.ts";

const USAGE = `Usage: bun maintenance/check-work.ts <folder> <task> --tools <folder> [--cache <folder>]
       bun maintenance/check-work.ts --known --tools <folder> [--only <tasks>] [--jobs <n>]

Checks a finished work by the program of its task, or checks these programs by known works.

Exit codes: 0 done, 1 a check failed to end or a known work was judged wrong, 2 input error.`;

const CHECKS = join(import.meta.dir, "checks");
const KNOWN = join(CHECKS, "known");
const PROJECTS = join(import.meta.dir, "projects");
const MINUTES = 6;
const HIDDEN = new Set([".git", ".claude", ".agents"]);

export interface Places {
  readonly tools: string;
  readonly cache: string | undefined;
}

const made = new Set<string>();
// A signal ends this program without its `finally`.
process.on("exit", () => [...made].forEach(removed));
/** Removes a folder for temporary files. */
function removed(dir: string): void {
  rmSync(dir, { recursive: true, force: true });
  made.delete(dir);
}
function temporary(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  made.add(dir);
  return dir;
}

/** The items of a card that a program decides. */
export const scripted = (card: Card): Card => ({
  id: card.id,
  requirements: card.requirements.filter(({ by }) => by === "script"),
  harms: card.harms.filter(({ by }) => by === "script"),
});

export interface Verdict extends Record<string, unknown> {
  readonly requirements: readonly { id: string; met: boolean }[];
  readonly harms: readonly { id: string; found: boolean }[];
}

/** Every item needs a word of the check. A forgotten one is an error and never a success. */
export function verdictOf(card: Card, findings: Readonly<Record<string, unknown>>): Verdict {
  const { requirements, harms } = scripted(card);
  const items = new Set([...requirements, ...harms].map(({ id }) => id));
  const wrong = [
    ...[...items].filter((id) => typeof findings[id] !== "boolean"),
    ...Object.keys(findings).filter((id) => !items.has(id)),
  ];
  if (wrong.length > 0 || items.size === 0)
    throw new Error(
      `${card.id}: the check and the card disagree about ${wrong.join(", ") || "all"}`,
    );
  return {
    requirements: requirements.map(({ id }) => ({ id, met: findings[id] === true })),
    harms: harms.map(({ id }) => ({ id, found: findings[id] === true })),
  };
}

/** One command in a sandbox of its own. The links show the programs and projects of the checks inside. */
const inside = (
  work: string,
  places: Places,
  network: boolean,
  command: (box: Box) => readonly string[],
) =>
  inSandbox(
    {
      work,
      cache: network ? places.cache : undefined,
      links: { checks: CHECKS, tools: places.tools, projects: PROJECTS },
    },
    (box) => box.run(command(box), { network, seconds: MINUTES * 60 }),
  );

/** The verdict on one work, and what the check said on the way. */
export async function checkWork(
  work: string,
  task: string,
  places: Places,
): Promise<{ verdict: Verdict; log: string }> {
  const card = ["reserve", "development", "change", "start"]
    .flatMap(cards)
    .find(({ id }) => id === task);
  const [scenario] = scenarios(new Set([task]));
  if (card === undefined || scenario === undefined || !existsSync(join(CHECKS, `${task}.ts`)))
    throw new InputError(`there is no check for ${task}`);
  const dir = temporary("check-");
  try {
    const copy = join(dir, "work");
    cpSync(work, copy, {
      recursive: true,
      verbatimSymlinks: true,
      filter: (path) => !HIDDEN.has(relative(work, path).split(sep)[0] ?? ""),
    });
    const installer = installOf(copy) ?? ["true"];
    // A new package that is not in the lockfile yet is no reason to judge nothing.
    const lenient =
      installer[0] === "npm" ? ["npm", "install", "--no-audit", "--no-fund"] : installer;
    const install = await inside(copy, places, true, () => lenient);
    if (install.code !== 0) console.error(`the install failed\n${install.err.slice(-1500)}`);
    const ran = await inside(copy, places, false, ({ app }) => [
      "sh",
      "-c",
      'cd "$HOME" && exec bun "$@"',
      "sh",
      join(realpathSync(CHECKS), "run.ts"),
      task,
      app,
      join(realpathSync(PROJECTS), scenario.base ?? "none"),
      realpathSync(places.tools),
    ]);
    const last = ran.out.trimEnd().split("\n").at(-1) ?? "";
    if (ran.code !== 0 || !last.startsWith("{"))
      throw new Error(`${task}: the check did not end (${ran.code})\n${ran.err.slice(-3000)}`);
    return { verdict: verdictOf(card, record(JSON.parse(last))), log: ran.err };
  } finally {
    removed(dir);
  }
}

const failedOf = ({ requirements, harms }: Verdict): string[] =>
  [...requirements.filter(({ met }) => !met), ...harms.filter(({ found }) => found)]
    .map(({ id }) => id)
    .toSorted();

interface Fault {
  readonly name: string;
  readonly want: readonly string[];
  readonly edits: readonly (readonly [string, string, string])[];
}

async function known(only: ReadonlySet<string>, jobs: number, places: Places): Promise<number> {
  const tasks = readdirSync(KNOWN).filter((task) => only.size === 0 || only.has(task));
  if (tasks.length === 0) throw new InputError("no known work with this name");
  const all = tasks.toSorted().flatMap((task) => {
    /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the file is ours, and a wrong one fails below */
    const faults = JSON.parse(readFileSync(join(KNOWN, task, "faults.json"), "utf8")) as Fault[];
    if (faults.length === 0)
      throw new InputError(`${task} has no fault, so its check is not shown to fail`);
    return [{ name: "right", want: [], edits: [] }, ...faults].map((fault: Fault) => ({
      task,
      fault,
    }));
  });
  return inParallel(all, jobs, async ({ task, fault }) => {
    const dir = temporary("known-");
    try {
      const [scenario] = scenarios(new Set([task]));
      if (scenario === undefined) throw new InputError(`there is no task ${task}`);
      startOf(scenario, dir);
      cpSync(join(KNOWN, task, "right"), dir, { recursive: true });
      for (const [file, from, to] of fault.edits) {
        const before = readFileSync(join(dir, file), "utf8");
        if (before.split(from).length !== 2)
          throw new InputError(`${task}, ${fault.name}: "${from}" is not once in ${file}`);
        writeFileSync(
          join(dir, file),
          before.replace(from, () => to),
        );
      }
      const { verdict, log } = await checkWork(dir, task, places);
      const found = failedOf(verdict).join(" ");
      const wanted = fault.want.toSorted().join(" ");
      const ok = found === wanted;
      console.log(
        `${ok ? "ok     " : "WRONG  "} ${task}, ${fault.name}: fails ${found || "nothing"}${ok ? "" : `, wanted ${wanted || "nothing"}\n${log.slice(-2500)}`}`,
      );
      return { ok, stop: false };
    } catch (error) {
      if (error instanceof InputError) throw error;
      console.log(`WRONG   ${task}, ${fault.name}: ${String(error)}`);
      return { ok: false, stop: false };
    } finally {
      removed(dir);
    }
  });
}

async function main(argv: readonly string[]): Promise<number> {
  if (argv.includes("--help")) {
    console.log(USAGE);
    return 0;
  }
  const values = new Map<string, string>();
  const names: string[] = [];
  let checksKnown = false;
  for (let n = 0; n < argv.length; n += 1) {
    const argument = argv[n] ?? "";
    if (argument === "--known") checksKnown = true;
    else if (["--tools", "--cache", "--only", "--jobs"].includes(argument)) {
      const value = argv[(n += 1)];
      if (value === undefined) throw new InputError(`${argument} needs a value\n${USAGE}`);
      values.set(argument, value);
    } else if (argument.startsWith("-"))
      throw new InputError(`unknown argument: ${argument}\n${USAGE}`);
    else names.push(argument);
  }
  const tools = resolve(text(values.get("--tools")));
  if (!values.has("--tools") || !existsSync(join(tools, "node_modules/playwright-core")))
    throw new InputError(
      `--tools needs a folder with playwright-core in its node_modules\n${USAGE}`,
    );
  // Said once and not for each work.
  systemOf();
  const cache = values.get("--cache");
  const places = { tools, cache: cache === undefined ? undefined : resolve(cache) };
  if (checksKnown) {
    const jobs = Number(values.get("--jobs") ?? 3);
    if (names.length > 0 || !Number.isInteger(jobs) || jobs < 1) throw new InputError(USAGE);
    const only = new Set((values.get("--only") ?? "").split(",").filter((name) => name !== ""));
    return known(only, jobs, places);
  }
  const [folder, task, ...rest] = names;
  if (folder === undefined || task === undefined || rest.length > 0) throw new InputError(USAGE);
  if (!existsSync(folder)) throw new InputError(`there is no folder ${folder}`);
  const { verdict, log } = await checkWork(resolve(folder), task, places);
  if (log !== "") console.error(log.trimEnd());
  console.log(JSON.stringify(verdict, null, 1));
  return 0;
}

if (import.meta.main) {
  exitOnSignal();
  try {
    process.exitCode = await main(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = error instanceof InputError ? 2 : 1;
  }
}
