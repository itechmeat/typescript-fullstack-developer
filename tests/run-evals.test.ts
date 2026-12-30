/**
 * Laws of maintenance/run-evals.ts. The agent is a small program made here, so
 * nothing is asked and nothing is paid.
 *
 *   E1  The side without the skill gets no trace of it, the side with it gets
 *       no expected behaviour, and both start from the same files.
 *   E2  A judge that prefers a place and not a result decides nothing.
 *   E3  The text for the judge does not name the skill, wherever it stood.
 *   E4  A run without an answer is a failure and is repeated; a finished one is not.
 *   E5  At the given share of a usage limit no new run starts.
 *   E6  Nothing to work on is an input error.
 *   E7  What the agent did to the history of its repository does not change what is kept.
 *   E8  With --before each side gets its own text and names its version.
 *   E9  --give shows each side its own version of a file, --side makes one side alone.
 *   E10 Agents that run at the same time never share a folder: a sandbox can take it away.
 *   E11 The time limit holds although something that the command started keeps its output open, and what was
 *       said before is kept. What a command answers after the limit is no answer.
 */
import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import * as fc from "fast-check";

import type * as RunEvals from "../maintenance/run-evals.ts";

const ROOT = process.env["SKILL_ROOT"] ?? resolve(import.meta.dir, "..");
const SCRIPT = join(ROOT, "maintenance/run-evals.ts");
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the path is a variable, so that a copy can be tested
const { ask, fold, forBothSides, objectIn, scenarios, startOf, withoutTraces } = (await import(
  SCRIPT
)) as typeof RunEvals;
const ID = "bug-fix-by-the-loop";

const made: string[] = [];
afterAll(() => {
  for (const folder of made) rmSync(folder, { recursive: true, force: true });
});

/** An agent that notes the folder it starts in, leaves a file and answers with `answer`, or with an error. */
function agent(answer: string, used = 0, second = true) {
  const folder = mkdtempSync(join(tmpdir(), "run-evals-"));
  made.push(folder);
  const file = join(folder, "agent.ts");
  const calls = join(folder, "calls");
  writeFileSync(
    file,
    `import { appendFileSync, writeFileSync } from "node:fs";
const prompt = await Bun.stdin.text();
appendFileSync(${JSON.stringify(calls)}, process.cwd() + "\\n");
writeFileSync("made-by-agent.txt", "a result");
const answer = ${JSON.stringify(answer)};
const statements = /<statements>\\n([\\s\\S]*?)\\n<\\/statements>/.exec(prompt)?.[1];
const grades = statements?.split("\\n").map(() => true);
const others = grades?.map(() => ${second});
const print = (event) => console.log(JSON.stringify(event));
console.log("a line of the program");
print({ rate_limit_info: { unifiedWindows: { week: { utilization: ${used} } } } });
print({
  type: "result",
  is_error: answer === "",
  result: grades ? JSON.stringify({ first: grades, second: others }) : answer,
  total_cost_usd: 1,
});
`,
  );
  const out = join(folder, "out");
  const start = (mode: string, only = ID) => {
    const command = mode === "report" ? [] : ["--", "bun", file];
    const child = Bun.spawnSync(
      ["bun", SCRIPT, mode, "--out", out, "--only", only, "--jobs", "1", ...command],
      { stdout: "pipe", stderr: "pipe" },
    );
    return { code: child.exitCode, text: `${child.stdout.toString()}${child.stderr.toString()}` };
  };
  const folders = () => (existsSync(calls) ? readFileSync(calls, "utf8").trim().split("\n") : []);
  return { out, start, folders, started: () => folders().length };
}

test("E1, E2, E4, E10: two sides, one start, and a judge of places decides nothing", () => {
  const { out, start, started, folders } = agent('{"winner":"first","why":"it is the first"}');
  expect(start("run")).toMatchObject({ code: 0 });
  const at = (side: string, path: string) => join(out, ID, side, "work", path);
  const skill = ".claude/skills/typescript-fullstack-developer";
  expect(existsSync(at("with", `${skill}/SKILL.md`))).toBe(true);
  for (const hidden of ["evals", "tests", "maintenance", ".git"])
    expect(existsSync(at("with", `${skill}/${hidden}`))).toBe(false);
  expect(existsSync(at("without", ".claude"))).toBe(false);
  for (const side of ["with", "without"]) {
    expect(existsSync(at(side, "specs/shipping.md"))).toBe(true);
    const changes = readFileSync(join(out, ID, side, "changes.diff"), "utf8");
    expect(changes).toContain("made-by-agent.txt");
    expect(changes).not.toContain("SKILL.md");
  }
  expect(started()).toBe(2);
  expect(start("run").code).toBe(0);
  expect(started()).toBe(2);

  expect(start("judge")).toMatchObject({ code: 0 });
  // Two runs and the four questions of the judge.
  expect(folders()).toHaveLength(6);
  expect(new Set(folders()).size).toBe(6);
  const report = start("report");
  expect(report.text).toContain("with the skill 0, without it 0, no difference 1");
  expect(report.code).toBe(0);
});

test("E8: with --before each side gets its own text and names its version", () => {
  const folder = mkdtempSync(join(tmpdir(), "run-evals-"));
  made.push(folder);
  const older = join(folder, "older");
  mkdirSync(join(older, "references/bun"), { recursive: true });
  mkdirSync(join(older, "maintenance"));
  writeFileSync(join(older, "SKILL.md"), '---\nmetadata:\n  version: "0.0.1"\n---\nold');
  writeFileSync(join(older, "references/bun/only-old.md"), "old");
  const say = JSON.stringify({ type: "result", is_error: false, result: "done" });
  const call = JSON.stringify({
    message: { content: [{ type: "tool_use", name: "Read", input: { path: "bun/only-old.md" } }] },
  });
  const start = (mode: string, before: string) =>
    Bun.spawnSync(
      ["bun", SCRIPT, mode, "--out", join(folder, "out"), "--only", ID, "--before", before].concat([
        "--",
        "sh",
        "-c",
        `echo '${call}'; echo '${say}'`,
      ]),
      { stdout: "pipe", stderr: "pipe" },
    ).exitCode;
  expect(start("run", older)).toBe(0);
  const skill = "work/.claude/skills/typescript-fullstack-developer";
  const at = (side: string, path: string) => join(folder, "out", ID, side, path);
  const numbersOf = (side: string) => objectIn(readFileSync(at(side, "numbers.json"), "utf8"));
  expect(readFileSync(at("without", `${skill}/SKILL.md`), "utf8")).toContain("old");
  expect(existsSync(at("without", `${skill}/maintenance`))).toBe(false);
  expect(existsSync(at("with", `${skill}/references/bun/only-old.md`))).toBe(false);
  expect(numbersOf("without")).toMatchObject({
    version: "0.0.1",
    skillFiles: ["references/bun/only-old.md"],
  });
  expect(numbersOf("with")).toMatchObject({ skillFiles: [] });
  expect(numbersOf("with")?.["version"]).not.toBe("0.0.1");

  // The same text on both sides, no skill at all, and a mode that makes no runs.
  const same = join(SCRIPT, "../..");
  expect(start("run", same)).toBe(2);
  expect(start("run", join(folder, "out"))).toBe(2);
  expect(start("judge", older)).toBe(2);
});

test("E9: --give shows each side its own version of a file, and --side makes one side alone", () => {
  const folder = mkdtempSync(join(tmpdir(), "run-evals-"));
  made.push(folder);
  const older = join(folder, "older");
  mkdirSync(older, { recursive: true });
  writeFileSync(join(older, "SKILL.md"), "the old words");
  const say = JSON.stringify({ type: "result", is_error: false, result: "done" });
  const out = join(folder, "out");
  const start = (...more: readonly string[]) =>
    Bun.spawnSync(
      ["bun", SCRIPT, "run", "--out", out, "--only", ID, "--before", older, ...more].concat([
        "--",
        "sh",
        "-c",
        `cat > prompt.txt; echo '${say}'`,
      ]),
      { stdout: "pipe", stderr: "pipe" },
    ).exitCode;
  const prompt = (side: string) => readFileSync(join(out, ID, side, "work/prompt.txt"), "utf8");
  // A file that one side does not have is found before a run is made.
  expect(start("--give", "references/bun/overview.md")).toBe(2);
  expect(start("--side", "both")).toBe(2);
  expect(existsSync(out)).toBe(false);

  expect(start("--give", "SKILL.md", "--side", "without")).toBe(0);
  expect(existsSync(join(out, ID, "with"))).toBe(false);
  expect(start("--give", "SKILL.md")).toBe(0);
  expect(prompt("without")).toContain("the old words");
  expect(prompt("with")).not.toContain("the old words");
  expect(prompt("with")).toContain("typescript-fullstack-developer");
  const request = scenarios(new Set([ID]))[0]?.query ?? "none";
  for (const side of ["with", "without"]) expect(prompt(side).endsWith(request)).toBe(true);
});

test("E9: a task on a shared project starts with its files, and its own files win", () => {
  const based = scenarios(new Set()).filter(({ base }) => base !== undefined);
  expect(based.length).toBeGreaterThan(0);
  for (const scenario of based) {
    const folder = mkdtempSync(join(tmpdir(), "run-evals-"));
    made.push(folder);
    startOf(scenario, folder);
    expect(existsSync(join(folder, "package.json"))).toBe(true);
    expect(existsSync(join(folder, "node_modules"))).toBe(false);
  }
});

test("E2: an expectation counts only when it is met in both places", () => {
  for (const second of [true, false]) {
    const { out, start } = agent('{"winner":"tie","why":""}', 0, second);
    expect(start("run").code).toBe(0);
    expect(start("judge").code).toBe(0);
    const { asked, met } = objectIn(readFileSync(join(out, ID, "verdict.json"), "utf8")) ?? {};
    expect(asked).toBeGreaterThan(0);
    const all = second ? asked : 0;
    expect(met).toEqual({ with: all, without: all });
  }
});

test("E4: a winner that is no place and no tie is a failure, not a tie", () => {
  const { out, start } = agent('{"winner":"with","why":""}');
  expect(start("run").code).toBe(0);
  expect(start("judge").code).toBe(1);
  expect(existsSync(join(out, ID, "verdict.json"))).toBe(false);
});

test("E4: no answer is a failure, and the run is done again", () => {
  const { start, started } = agent("");
  const runs = [start("run"), start("run")];
  expect(runs.map(({ code }) => code)).toEqual([1, 1]);
  // A run that broke off ends with 1 as well, so a failure shows what was said.
  expect(started(), runs.map(({ text }) => text).join("\n")).toBe(4);
});

test("E5: at the share of the limit no new run starts", () => {
  const { start, started } = agent("ready", 0.95);
  expect(start("run").code).toBe(1);
  expect(started()).toBe(1);
});

test("E7: a rewritten or removed history changes nothing, and the skill is no change", () => {
  const folder = mkdtempSync(join(tmpdir(), "run-evals-"));
  made.push(folder);
  const kept = ["true", "rm -rf .git", "rm -rf .git && git init -q && git add -A"].map(
    (history, index) => {
      const out = join(folder, `out-${index}`);
      const work = `mkdir -p .agents && mv .claude/skills .agents/ 2>/dev/null; echo new > made.txt; ${history}; echo '{"type":"result","is_error":false,"result":"done"}'`;
      const child = Bun.spawnSync(
        ["bun", SCRIPT, "run", "--out", out, "--only", ID, "--jobs", "1", "--", "sh", "-c", work],
        { stdout: "pipe", stderr: "pipe" },
      );
      expect(child.exitCode).toBe(0);
      return ["with", "without"].map((side) =>
        readFileSync(join(out, ID, side, "changes.diff"), "utf8"),
      );
    },
  );
  const [[first] = []] = kept;
  expect(first).toContain("+++ b/made.txt");
  expect(first?.split("diff --git")).toHaveLength(2);
  for (const change of kept.flat()) expect(change).toBe(first ?? "");
});

test("E4: an answer of a command that failed is none, and its error is shown in whole", () => {
  const folder = mkdtempSync(join(tmpdir(), "run-evals-"));
  made.push(folder);
  const say = JSON.stringify({ type: "result", is_error: false, result: "done" });
  // Like a sandbox that could not put the work back: the answer is there and the work is not.
  const error = `the work ${"x".repeat(300)} lies in /tmp/home-abc/app`;
  const command = ["sh", "-c", `echo '${say}'; echo '${error}' >&2; exit 1`];
  const out = join(folder, "out");
  const { exitCode, stdout } = Bun.spawnSync(
    ["bun", SCRIPT, "run", "--out", out, "--only", ID, "--side", "with", "--", ...command],
    { stdout: "pipe" },
  );
  expect(exitCode).toBe(1);
  expect(stdout.toString()).toContain(`exit code 1: ${error}`);
  for (const name of ["numbers.json", "changes.diff", "answer.md"])
    expect(existsSync(join(out, ID, "with", name))).toBe(false);
});

test("E11: the time limit does not wait for what the command left behind", async () => {
  const folder = mkdtempSync(join(tmpdir(), "run-evals-"));
  made.push(folder);
  const say = JSON.stringify({ type: "result", is_error: false, result: "done" });
  const began = performance.now();
  const command = ["sh", "-c", `echo '${say}'; sleep 30 & wait`];
  const { all, answer, why } = await ask(command, folder, "", 0.01);
  expect(performance.now() - began).toBeLessThan(20_000);
  expect(all).toHaveLength(1);
  expect(answer).toBeUndefined();
  expect(why).toStartWith("exit code 143");
});

test("E11: an answer after the time limit is none, and one before it counts", async () => {
  const folder = mkdtempSync(join(tmpdir(), "run-evals-"));
  made.push(folder);
  const say = JSON.stringify({ type: "result", is_error: false, result: "done" });
  const program = `trap 'kill $!; echo "$1"; exit 0' TERM; sleep 30 & wait`;
  const late = ["sh", "-c", program, "sh", say];
  const { all, answer, why } = await ask(late, folder, "", 0.01);
  expect(all).toHaveLength(1);
  expect(answer).toBeUndefined();
  expect(why).toStartWith("exit code 0 at the time limit");
  expect((await ask(["echo", say], folder, "", 1)).answer).toBe("done");
});

test("E6: nothing to work on is an input error", () => {
  const { start } = agent("ready");
  expect(start("run", "no-such-scenario").code).toBe(2);
  expect(start("judge").code).toBe(2);
  expect(start("report").code).toBe(2);
});

test("E2: only a result that is named in both places wins", () => {
  const places = ["first", "second", "tie", 7] as const;
  for (const asked of places) {
    for (const exchanged of places) {
      const pair = `${asked} ${exchanged}`;
      const wins = pair === "first second" ? "with" : pair === "second first" ? "without" : "tie";
      expect({ pair, wins: fold(asked, exchanged) }).toEqual({ pair, wins });
    }
  }
});

test("E3: no trace of the skill is left, and other text stays", async () => {
  const traces = [
    ".claude/skills/typescript-fullstack-developer/references/zod/shared-and-stored.md",
    ".agents/skills/typescript-fullstack-developer/SKILL.md",
    "/home/dev/out/one-scenario/with/work/package.json",
    "[App](/home/dev/out/one-scenario/without/work/src/app.ts)",
    "references/zod/borders.md",
    "scripts/hono/app-probe.ts",
    "SKILL.md",
    "the skill",
    "tfd",
    "SUBJECT:",
  ];
  const part = fc.constantFrom(...traces, "const a = 1;", "src/app.ts");
  await fc.assert(
    fc.property(fc.array(part, { minLength: 1 }), (parts) => {
      const shown = withoutTraces(parts.join(" \n "));
      expect(shown).not.toMatch(
        /skill|tfd|\.agents|\.claude|references\/|scripts\/hono|typescript-fullstack|zod|SUBJECT|\/work\/|one-scenario/i,
      );
      const kept = (value: string) => value.split("src/app.ts").length;
      expect(kept(shown)).toBe(kept(parts.join(" \n ")));
    }),
  );
});

test("expectations that name a file of the skill are not asked of both sides", () => {
  expect(
    forBothSides([
      "Reads references/zod/overview.md",
      "Runs css-audit.ts and reports it",
      "Answers 404 for an invoice of another company",
      "Reads overview.md, then layout.md",
    ]),
  ).toEqual(["Answers 404 for an invoice of another company"]);
});

test("the object in an answer is found in a fence, and nothing is made up", () => {
  expect(objectIn('Here:\n```json\n{"winner":"tie"}\n```')).toEqual({ winner: "tie" });
  expect(objectIn("no object")).toBeUndefined();
});
