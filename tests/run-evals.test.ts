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
 */
import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import * as fc from "fast-check";

import type * as RunEvals from "../maintenance/run-evals.ts";

const ROOT = process.env["SKILL_ROOT"] ?? resolve(import.meta.dir, "..");
const SCRIPT = join(ROOT, "maintenance/run-evals.ts");
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the path is a variable, so that a copy can be tested
const { fold, forBothSides, objectIn, withoutTraces } = (await import(SCRIPT)) as typeof RunEvals;
const ID = "bug-fix-by-the-loop";

const made: string[] = [];
afterAll(() => {
  for (const folder of made) rmSync(folder, { recursive: true, force: true });
});

/** An agent that notes its start, leaves a file and answers with `answer`, or with an error. */
function agent(answer: string, used = 0, second = true) {
  const folder = mkdtempSync(join(tmpdir(), "run-evals-"));
  made.push(folder);
  const file = join(folder, "agent.ts");
  const calls = join(folder, "calls");
  writeFileSync(
    file,
    `import { appendFileSync, writeFileSync } from "node:fs";
const prompt = await Bun.stdin.text();
appendFileSync(${JSON.stringify(calls)}, "started\\n");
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
  const started = () =>
    existsSync(calls) ? readFileSync(calls, "utf8").trim().split("\n").length : 0;
  return { out, start, started };
}

test("E1, E2, E4: two sides, one start, and a judge of places decides nothing", () => {
  const { out, start, started } = agent('{"winner":"first","why":"it is the first"}');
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
  const report = start("report");
  expect(report.text).toContain("with the skill 0, without it 0, no difference 1");
  expect(report.code).toBe(0);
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
  expect(start("run").code).toBe(1);
  expect(start("run").code).toBe(1);
  expect(started()).toBe(4);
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
