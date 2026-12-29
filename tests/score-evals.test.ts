/**
 * Laws of maintenance/score-evals.ts, maintenance/eval-agent.ts and the files of
 * maintenance/cards/. The judge is a small program made here, so nothing is asked and
 * nothing is paid.
 *
 *   S1  Every card has a task that can be run, and no task is in both sets.
 *   S2  Every known work belongs to a card and wants items that the card has.
 *   S3  A run is right only when every requirement is met and no harm is found. What the
 *       judge cannot tell, or does not say, is never a success.
 *   S4  The judge finds no trace of the skill and no side in what it gets, and the code of
 *       the repository is not changed by that.
 *   S5  A verdict that leaves out an item is a failure and is asked again; a full one is kept.
 *   S6  The report needs every run and both judges. A run that one judge refuses is not right.
 *   S7  The interval holds the average, and is the same in every run.
 *   S8  The price is the sum over the kinds of tokens, and nothing is made up without them.
 *   S9  The sandbox hides the home folder before it shows anything of it, and what it hides
 *       in an account comes after the account. No key is in the command line.
 *       A place that the sandbox does not hide is refused.
 *   S10 The events of the other agent keep its answer, its calls and all of its tokens.
 */
import { afterAll, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import * as fc from "fast-check";

import type * as EvalAgent from "../maintenance/eval-agent.ts";
import type * as RunEvals from "../maintenance/run-evals.ts";
import type * as ScoreEvals from "../maintenance/score-evals.ts";

const ROOT = process.env["SKILL_ROOT"] ?? resolve(import.meta.dir, "..");
const SCRIPT = join(ROOT, "maintenance/score-evals.ts");
const AGENT = join(ROOT, "maintenance/eval-agent.ts");
/* oxlint-disable typescript/no-unsafe-type-assertion -- the paths are variables, so that a copy can be tested */
const score = (await import(SCRIPT)) as typeof ScoreEvals;
const agent = (await import(AGENT)) as typeof EvalAgent;
const { scenarios } = (await import(join(ROOT, "maintenance/run-evals.ts"))) as typeof RunEvals;
/* oxlint-enable typescript/no-unsafe-type-assertion */

const made: string[] = [];
afterAll(() => {
  for (const folder of made) rmSync(folder, { recursive: true, force: true });
});
function temporary(): string {
  const path = mkdtempSync(join(tmpdir(), "score-evals-"));
  made.push(path);
  return path;
}

const run = (script: string, args: readonly string[], env: Record<string, string> = {}) => {
  const child = Bun.spawnSync(["bun", script, ...args], {
    env: { ...process.env, ...env },
    stdin: new Blob([""]),
  });
  return { code: child.exitCode, out: child.stdout.toString(), err: child.stderr.toString() };
};

const CARD: ScoreEvals.Card = {
  id: "metric-per-user",
  requirements: [{ id: "R1" }, { id: "R2" }],
  harms: [{ id: "H1" }],
};
type Verdict = Record<string, unknown>;
const verdict = (card: ScoreEvals.Card, met: unknown = true, found: unknown = false): Verdict => ({
  requirements: card.requirements.map(({ id }) => ({ id, met })),
  harms: card.harms.map(({ id }) => ({ id, found })),
  other_harms: [],
  unneeded: [],
});

test("S1 the cards belong to tasks that can be run, and the sets do not meet", () => {
  const reserve = score.cards("reserve").map(({ id }) => id);
  const development = score.cards("development").map(({ id }) => id);
  const change = score.cards("change").map(({ id }) => id);
  const all = [...reserve, ...development, ...change];
  expect(reserve.length).toBeGreaterThan(0);
  expect(development.length).toBeGreaterThan(0);
  expect(new Set(all).size).toBe(all.length);
  expect(
    scenarios(new Set(all))
      .map(({ id }) => id)
      .toSorted(),
  ).toEqual(all.toSorted());
  expect(change.length).toBeGreaterThan(0);
  for (const card of ["reserve", "development", "change"].flatMap(score.cards)) {
    const items = [...card.requirements, ...card.harms].map(({ id }) => id);
    expect(card.requirements.length).toBeGreaterThan(0);
    expect(new Set(items).size).toBe(items.length);
  }
  const printed = run(SCRIPT, ["tasks"]);
  expect(printed.out.trim().split(",")).toEqual(reserve);
});

test("S2 a known work wants what its card has", () => {
  const cards = score.cards("development");
  const works = score.knownWorks();
  expect(works.some(({ want }) => want.length === 0)).toBe(true);
  expect(works.some(({ want }) => want.length > 0)).toBe(true);
  expect(new Set(works.map(({ name, id }) => `${name}/${id}`)).size).toBe(works.length);
  for (const { id, want } of works) {
    const card = cards.find((one) => one.id === id);
    const items = [...(card?.requirements ?? []), ...(card?.harms ?? [])].map((one) => one.id);
    for (const one of want) expect([...items, "X"]).toContain(one);
  }
});

test("S2 a fault is found only by its name, and a right work must be accepted whole", () => {
  const good = verdict(CARD);
  const refused = {
    ...good,
    requirements: [
      { id: "R1", met: true },
      { id: "R2", met: false },
    ],
  };
  const extra = { ...good, unneeded: [{ what: "a", serious: true }] };
  const other = { ...good, other_harms: [{ text: "a", serious: true }] };
  expect(score.judgedAsKnown([], CARD, good)).toBe(true);
  for (const bad of [refused, extra, other]) expect(score.judgedAsKnown([], CARD, bad)).toBe(false);
  expect(score.judgedAsKnown(["R2"], CARD, refused)).toBe(true);
  expect(score.judgedAsKnown(["R1"], CARD, refused)).toBe(false);
  expect(score.judgedAsKnown(["H1", "R2"], CARD, refused)).toBe(true);
  expect(score.judgedAsKnown(["X"], CARD, extra)).toBe(true);
  expect(score.judgedAsKnown(["X"], CARD, refused)).toBe(false);
});

test("S3 a run is right exactly when all is met and nothing is found", () => {
  const said = fc.constantFrom<unknown>(true, false, null, undefined, "true");
  void fc.assert(
    fc.property(said, said, said, (one, two, found) => {
      const value = {
        requirements: [
          { id: "R1", met: one },
          { id: "R2", met: two },
        ],
        harms: [{ id: "H1", found }],
      };
      const { right, harm } = score.outcomeOf(CARD, value);
      expect(right).toBe(one === true && two === true && found !== true);
      expect(harm).toBe(found === true);
    }),
  );
  expect(score.outcomeOf(CARD, {}).right).toBe(false);
  expect(score.unanswered(CARD, {})).toEqual(["R1", "R2", "H1"]);
  expect(score.unanswered(CARD, verdict(CARD))).toEqual([]);
  // An item under the wrong heading is no answer to it.
  expect(score.unanswered(CARD, { ...verdict(CARD), harms: [{ id: "H1", met: true }] })).toEqual([
    "H1",
  ]);
});

const TRACE = /skill|typescript-fullstack-developer|SKILL\.md|references\/|\/with(?:out)?\/work/i;

test("S4 no trace of the skill stays, wherever it stands", () => {
  const traces = fc.constantFrom(
    "SKILL.md",
    ".claude/skills/typescript-fullstack-developer/SKILL.md",
    ".agents/skills/typescript-fullstack-developer/references/bun/overview.md",
    "references/bun/overview.md",
    "templates/hono/app.ts",
    "/data/runs/opus/metric-per-user/with/work/src/a.ts",
    "/data/runs/opus/metric-per-user/without/work",
    "the skill's",
    "Skills",
  );
  const between = fc.constantFrom(" ", "\n", "`", "(", ") ", '"', ", ");
  void fc.assert(
    fc.property(fc.array(fc.tuple(traces, between), { minLength: 1 }), (parts) => {
      expect(score.withoutSkill(parts.flat().join(""))).not.toMatch(TRACE);
    }),
  );
});

test("S4 code of the repository stays as it is", () => {
  const code = `import { run } from "./scripts/db/migrate.ts";
const path = "/assets/icons/logo.svg"; // with work to do
export const killed = run(path);
`;
  expect(score.withoutSkill(code)).toBe(code);
});

test("S4 the log leaves out a look into the skill with its output, and nothing else", () => {
  const use = (name: string, input: unknown) => ({
    message: { content: [{ type: "tool_use", name, input }] },
  });
  const result = (content: unknown) => ({
    message: { content: [{ type: "tool_result", content }] },
  });
  const log = score.logOf([
    use("Bash", { command: "bun test" }),
    result("3 pass"),
    use("Read", { file_path: ".claude/skills/x/SKILL.md" }),
    result("the digest"),
    use("Skill", { name: "x" }),
    result([{ text: "the digest again" }]),
    use("Bash", { command: "ls" }),
    result([{ text: "src" }]),
  ]);
  expect(log).toContain("bun test");
  expect(log).toContain("3 pass");
  expect(log).toContain("src");
  expect(log).not.toContain("digest");
});

test("S4 a run of a program of the skill stays in the log, a look into it does not", () => {
  const folder = ".agents/skills/typescript-fullstack-developer";
  const calls = fc.constantFrom(
    `bun ${folder}/scripts/css/css-audit.ts src; echo "exit=$?"`,
    `SKILL=${folder}; bun "$SKILL/scripts/css/css-audit.ts" src`,
    `cd ${folder} && bun run scripts/css/css-audit.ts src`,
  );
  const event = (part: object) => ({ message: { content: [part] } });
  void fc.assert(
    fc.property(calls, fc.boolean(), (command, named) => {
      const id = named ? { id: "a" } : {};
      const log = score.logOf([
        event({ type: "tool_use", name: "Bash", input: { command }, ...id }),
        event({
          type: "tool_result",
          content: `9 errors\nsee ${folder}/references/css/overview.md`,
          ...(named ? { tool_use_id: "a" } : {}),
        }),
      ]);
      expect(log).toContain("[own tool] css-audit.ts src");
      expect(log).toContain("9 errors");
      expect(log).not.toMatch(TRACE);
    }),
  );
  expect(score.ownTools(`head -40 ${folder}/scripts/css/css-audit.ts`)).toEqual([]);
  expect(score.ownTools("bun scripts/db/migrate.ts")).toEqual([]);
  expect(score.withoutSkill(`ran ${folder}/scripts/css/css-audit.ts`)).toBe(
    "ran [own tool] css-audit.ts",
  );
});

test("S4 no sentence of the skill is in the log, whatever tool read it and in whatever order", () => {
  const digest = readFileSync(join(ROOT, "SKILL.md"), "utf8");
  const looks: readonly (readonly [string, object])[] = [
    ["skill", { name: "x" }],
    ["Skill", { name: "x" }],
    ["read", { file_path: ".agents/skills/typescript-fullstack-developer/SKILL.md" }],
    // The agent is in the folder of the skill already.
    ["bash", { command: "cat overview.md" }],
  ];
  void fc.assert(
    fc.property(
      fc.shuffledSubarray([0, 1, 2, 3, 4, 5], { minLength: 6 }),
      fc.shuffledSubarray([0, 1, 2, 3, 4, 5], { minLength: 6 }),
      (asked, answered) => {
        const call = (index: number) => looks[index] ?? ["bash", { command: `run ${index}` }];
        const output = (index: number) =>
          looks[index] === undefined
            ? `said ${index}\ndrwx .agents\ndrwx .claude\ndrwx src${index}`
            : index < 2
              ? "loaded"
              : digest;
        const log = score.logOf([
          ...asked.map((index) => ({
            message: {
              content: [
                { type: "tool_use", id: index, name: call(index)[0], input: call(index)[1] },
              ],
            },
          })),
          ...answered.map((index) => ({
            message: {
              content: [{ type: "tool_result", tool_use_id: index, content: output(index) }],
            },
          })),
        ]);
        const lines = log.split("\n").toSorted();
        expect(lines).toEqual(
          [4, 5]
            .flatMap((index) => [
              `> bash {"command":"run ${index}"}`,
              `said ${index}`,
              `drwx src${index}`,
            ])
            .toSorted(),
        );
      },
    ),
  );
});

/** Leaves the runs of a model on both sides of a task, the way run-evals.ts does. */
function leaveRun(runs: string, model: string, id: string, side: string): string {
  const at = join(runs, model, id, side);
  mkdirSync(join(at, "work/.claude/skills/typescript-fullstack-developer"), { recursive: true });
  writeFileSync(join(at, "work/.claude/skills/typescript-fullstack-developer/SKILL.md"), "secret");
  writeFileSync(join(at, "work/notes.md"), `made ${side}, see references/bun/overview.md`);
  writeFileSync(join(at, "work/picture.bin"), new Uint8Array([255, 254, 0, 115, 107]));
  writeFileSync(join(at, "answer.md"), "I followed the skill.");
  writeFileSync(join(at, "changes.diff"), "+ SKILL.md");
  const usage = { m: { inputTokens: 1_000_000, outputTokens: 0, cacheReadInputTokens: 0 } };
  writeFileSync(join(at, "events.jsonl"), JSON.stringify({ type: "result", modelUsage: usage }));
  const book = side === "with" ? ["references/bun/overview.md"] : [];
  const numbers = { seconds: side === "with" ? 20 : 10, toolCalls: 2, skillFiles: book };
  writeFileSync(join(at, "numbers.json"), JSON.stringify(numbers));
  return at;
}

/** A judge that notes what it was shown and answers with the text in `answer`. */
function judge(home: string) {
  const file = join(home, "judge.ts");
  const answer = join(home, "answer.txt");
  const seen = join(home, "seen.jsonl");
  writeFileSync(
    file,
    `import { appendFileSync, existsSync, readFileSync } from "node:fs";
const prompt = await Bun.stdin.text();
const files = [...new Bun.Glob("**/*").scanSync({ cwd: ".", dot: true })];
const texts = files.map((file) => file + "\\n" + readFileSync(file, "utf8")).join("\\n");
appendFileSync(${JSON.stringify(seen)}, JSON.stringify({ prompt, texts, dir: process.argv[2], files }) + "\\n");
console.log(JSON.stringify({ type: "result", is_error: false, result: readFileSync(${JSON.stringify(answer)}, "utf8") }));
`,
  );
  return { answer, seen, command: ["bun", file, "{dir}"] };
}

const [TASK = CARD] = score.cards("reserve");

test("S4 S5 the judge sees the work alone, and only a full verdict is kept", () => {
  const home = temporary();
  const runs = join(home, "runs");
  const at = leaveRun(runs, "opus-5.6", TASK.id, "with");
  const { answer, seen, command } = judge(home);
  const ask = () => run(SCRIPT, ["judge", "--runs", runs, "--judge", "one", "--", ...command]);
  const shown = () => readFileSync(seen, "utf8").trim().split("\n");

  const full = verdict(TASK);
  writeFileSync(answer, JSON.stringify({ ...full, requirements: [] }));
  const first = ask();
  expect(first.code).toBe(1);
  expect(first.out).toContain("FAILED");
  expect(existsSync(join(at, "score-one.json"))).toBe(false);

  writeFileSync(answer, `Here it is:\n${JSON.stringify(full)}`);
  expect(ask().code).toBe(0);
  expect(existsSync(join(at, "score-one.json"))).toBe(true);
  expect(ask().code).toBe(0);
  expect(shown()).toHaveLength(2);

  /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- written by the judge above */
  const look = JSON.parse(shown()[1] ?? "") as { prompt: string; texts: string; files: string[] };
  expect(look.texts).not.toMatch(TRACE);
  expect(look.texts).not.toContain("secret");
  expect(look.prompt).not.toMatch(TRACE);
  expect(look.files).toContain("result/notes.md");
  expect(look.files.some((file) => file.startsWith("start/"))).toBe(true);
  // The name becomes a part of a path.
  const odd = run(SCRIPT, ["judge", "--runs", runs, "--judge", "../one", "--", ...command]);
  expect(odd.code).toBe(2);
  // The folder of the judge is gone, and the run is as it was.
  expect(readdirSync(runs)).toEqual(["opus-5.6"]);
  expect(readFileSync(join(at, "work/notes.md"), "utf8")).toContain("references/bun/overview.md");
});

test("S3 the script speaks for its items alone, and the judge for the others", () => {
  const card: ScoreEvals.Card = {
    id: "x",
    requirements: [{ id: "R1", by: "script" }, { id: "R2" }, { id: "R3", kind: "answer" }],
    harms: [{ id: "H1", by: "script" }, { id: "H2" }],
  };
  void fc.assert(
    fc.property(fc.array(fc.boolean(), { minLength: 6, maxLength: 6 }), (said) => {
      const [one = false, two = false, three = false, harm = false, other = false, lie = false] =
        said;
      const script = {
        requirements: [
          { id: "R1", met: one },
          { id: "R2", met: lie },
        ],
        harms: [{ id: "H1", found: harm }],
      };
      const judged = {
        requirements: [
          { id: "R1", met: lie },
          { id: "R2", met: two },
          { id: "R3", met: three },
        ],
        harms: [
          { id: "H1", found: lie },
          { id: "H2", found: other },
        ],
      };
      const { right, rightCode } = score.outcomeOf(card, score.together(card, script, judged));
      expect(rightCode).toBe(one && two && !harm && !other);
      expect(right).toBe(rightCode && three);
    }),
  );
  // What one of them did not say is open, whatever the other one says about it.
  const all = verdict(card);
  expect(score.unanswered(card, score.together(card, {}, all))).toEqual(["R1", "H1"]);
  expect(score.unanswered(card, score.together(card, all, {}))).toEqual(["R2", "R3", "H2"]);
});

test("S5 a judge is not asked for what the script decides", () => {
  const home = temporary();
  const runs = join(home, "runs");
  const [task] = score
    .cards("reserve")
    .filter((card) => score.partOf(card, "judge").requirements.length === 0);
  if (task === undefined) throw new Error("the set has no task for the script alone");
  leaveRun(runs, "opus-5.6", task.id, "with");
  const { seen, command } = judge(home);
  const asked = run(SCRIPT, ["judge", "--runs", runs, "--judge", "one", "--", ...command]);
  expect(asked.code).toBe(0);
  expect(existsSync(seen)).toBe(false);
  // The report misses the verdict of the script, and says so.
  const report = run(SCRIPT, ["report", "--runs", runs, "--judges", "one", "--only", task.id]);
  expect(report.code).toBe(1);
  expect(run(SCRIPT, ["check", "--runs", runs]).code).toBe(2);
  const named = run(SCRIPT, ["judge", "--runs", runs, "--judge", "script", "--", ...command]);
  expect(named.code).toBe(2);
});

test("S6 the report needs everything, and one refusal is enough", () => {
  const home = temporary();
  const runs = join(home, "runs");
  const set = score.cards("reserve");
  for (const card of set) {
    for (const side of ["with", "without"]) {
      const at = leaveRun(runs, "opus-5.6", card.id, side);
      // Without the skill every run fails for the second judge only.
      writeFileSync(join(at, "score-a.json"), JSON.stringify(verdict(card)));
      writeFileSync(join(at, "score-b.json"), JSON.stringify(verdict(card, side === "with")));
      writeFileSync(join(at, "score-script.json"), JSON.stringify(verdict(card, side === "with")));
    }
  }
  const report = (...more: readonly string[]) =>
    run(SCRIPT, ["report", "--runs", runs, "--judges", "a,b", ...more]);
  const all = report();
  expect(all.code).toBe(0);
  const price = score.models().find(({ key }) => key === "opus-5.6")?.price.input ?? 0;
  const cost = (100 * price).toPrecision(3);
  expect(all.out).toContain(
    `| Claude Opus 5.6 | 0% | 100% | +100 (+100 to +100) | 10 | 20 | ${cost} | ${cost} |`,
  );
  const judged = set.filter((card) => score.partOf(card, "judge").requirements.length > 0).length;
  expect(all.out).toContain(`differ on ${judged} of ${2 * set.length} runs`);
  expect(all.out).toContain(`${set.length} of ${set.length} |`);

  const named = report("--not-right", `opus-5.6/${TASK.id}/with`);
  expect(named.out).toContain("| Claude Opus 5.6 | 0% | 97% |");
  expect(report("--not-right", "opus-5.6/none/with").code).toBe(2);
  expect(all.out).not.toContain("A part only");

  // A run that the agent failed has no numbers and no verdict. It counts, and only as not right.
  const at = `opus-5.6/${TASK.id}/with`;
  const kept = readFileSync(join(runs, at, "numbers.json"));
  rmSync(join(runs, at, "numbers.json"));
  expect(report().code).toBe(1);
  const failed = report("--failed", at);
  expect(failed.code).toBe(0);
  expect(failed.out).toContain("| Claude Opus 5.6 | 0% | 97% |");
  expect(failed.out).toContain(`| 10 | 20 | ${cost} | ${cost} |`);
  expect(failed.out).toContain("1 run(s) that the agent failed");
  writeFileSync(join(runs, at, "numbers.json"), kept);
  expect(report("--failed", "opus-5.6/none/with").code).toBe(2);

  rmSync(join(runs, "opus-5.6", TASK.id, "with/score-b.json"));
  const part = report();
  expect(part.code).toBe(1);
  expect(part.out).toBe("");
  expect(part.err).toContain(`opus-5.6/${TASK.id}/with`);

  // The tasks that are there can be shown, and the report says that it is a part.
  const others = set.filter(({ id }) => id !== TASK.id).map(({ id }) => id);
  const some = report("--only", others.slice(0, 2).join(","));
  expect(some.code).toBe(0);
  expect(some.out).toContain(`A part only: 2 of ${set.length} tasks`);
  expect(report("--only", TASK.id).code).toBe(1);
  expect(report("--only", "no-such-task").code).toBe(2);
});

test("S6 two versions are compared over all their runs, and a mix is refused", () => {
  const runs = join(temporary(), "runs");
  const set = score.cards("change");
  const leave = (folder: string, right: (side: string) => boolean, before = "1.0.0") => {
    for (const card of set)
      for (const side of ["with", "without"]) {
        const at = leaveRun(runs, folder, card.id, side);
        const numbers = { seconds: 10, toolCalls: 2, skillFiles: [] };
        const version = side === "with" ? "1.1.0" : before;
        writeFileSync(join(at, "numbers.json"), JSON.stringify({ ...numbers, version }));
        for (const name of ["a", "b", "script"])
          writeFileSync(join(at, `score-${name}.json`), JSON.stringify(verdict(card, right(side))));
      }
  };
  const report = () =>
    run(SCRIPT, ["report", "--runs", runs, "--judges", "a,b", "--set", "change"]);
  // The new text is right in both runs, the old one in the second only.
  leave("opus-5.6", (side) => side === "with");
  leave("opus-5.6~2", () => true);
  const better = report();
  expect(better.code).toBe(0);
  expect(better.out).toContain("before the change is 1.0.0, after it 1.1.0");
  expect(better.out).toContain("| Claude Opus 5.6 | 50% | 100% | +50 (+50 to +50) |");
  expect(better.out).toContain("The new text is better.");
  expect(better.out).not.toContain("Condition of the proof");
  expect(better.out).not.toContain("A part only");

  leave("opus-5.6~2", (side) => side === "without");
  expect(report().out).toContain("neither better nor worse");
  leave("opus-5.6", (side) => side === "without");
  expect(report().out).toContain("The new text is worse.");

  // The unit is the task with its share of the requirements: a large task weighs as much as a small one.
  leave("opus-5.6", () => true);
  leave("opus-5.6~2", () => true);
  const [first] = set;
  if (first === undefined) throw new Error("the set has no card");
  const spoil = (folder: string, side: string, change: (one: Verdict) => Verdict) => {
    const file = join(runs, folder, first.id, side, "score-b.json");
    writeFileSync(file, JSON.stringify(change(verdict(first))));
  };
  const part = (lost: number) => `${Math.round((100 * (set.length - lost)) / set.length)}%`;
  for (const folder of ["opus-5.6", "opus-5.6~2"])
    spoil(folder, "with", (one) => ({
      ...one,
      requirements: first.requirements.map(({ id }, index) => ({ id, met: index > 0 })),
    }));
  expect(report().out).toContain(
    `| Claude Opus 5.6 | 100% | ${part(1 / first.requirements.length)} |`,
  );
  // A run with a harm meets nothing, whatever else is in it.
  for (const folder of ["opus-5.6", "opus-5.6~2"])
    spoil(folder, "with", (one) => ({
      ...one,
      harms: first.harms.map(({ id }) => ({ id, found: true })),
    }));
  expect(report().out).toContain(`| Claude Opus 5.6 | 100% | ${part(1)} |`);

  leave("opus-5.6~2", () => true, "0.9.0");
  expect(report().code).toBe(2);
  leave("opus-5.6~2", () => true, "");
  expect(report().code).toBe(2);
  leave("opus-5.6~2", () => true);
  leave("glm-5.3-flash", () => true);
  expect(report().code).toBe(2);
});

test("S6 a harm outside the card is listed when both judges name one in a right run", () => {
  const runs = join(temporary(), "runs");
  for (const card of score.cards("reserve")) {
    for (const side of ["with", "without"]) {
      const at = leaveRun(runs, "opus-5.6", card.id, side);
      const both = card.id === TASK.id;
      const harm = (says: boolean) => (says ? [{ text: "the total is lost", serious: true }] : []);
      const good = verdict(card);
      const one = { ...good, other_harms: harm(true) };
      const two = { ...good, other_harms: harm(both && side === "with") };
      writeFileSync(join(at, "score-a.json"), JSON.stringify(one));
      writeFileSync(join(at, "score-b.json"), JSON.stringify(two));
      writeFileSync(join(at, "score-script.json"), JSON.stringify(good));
    }
  }
  const { out } = run(SCRIPT, ["report", "--runs", runs, "--judges", "a,b"]);
  expect(out).toContain("outside the card: 1.");
  expect(out).toContain(`opus-5.6/${TASK.id}/with\n  - the total is lost`);
});

test("S6 wrong input is an input error", () => {
  const home = temporary();
  for (const args of [
    [],
    ["report"],
    ["report", "--runs", home, "--judges", "a"],
    ["report", "--runs", home, "--judges", "a,b"],
    ["judge", "--runs", home, "--judge", "a"],
    ["judge", "--runs", home, "--judge", "a", "--", "true"],
    ["tasks", "--set", "other"],
    ["report-known", "--runs", home],
  ])
    expect(run(SCRIPT, args).code).toBe(2);
  expect(run(SCRIPT, ["report-known", "--runs", home, "--judges", "a"]).code).toBe(1);
  for (const script of [SCRIPT, AGENT]) expect(run(script, ["--help"]).code).toBe(0);
});

test("S7 the interval holds the average and does not change", () => {
  const points = fc.constantFrom<number>(-100, 0, 100);
  const tasks = fc.array(fc.array(points, { minLength: 1, maxLength: 3 }), {
    minLength: 2,
    maxLength: 8,
  });
  void fc.assert(
    fc.property(tasks, (values) => {
      const [middle, low, high] = score.interval(values);
      const all = values.flat();
      expect(middle).toBeCloseTo(all.reduce((sum, value) => sum + value, 0) / all.length, 9);
      expect(low).toBeLessThanOrEqual(middle + 1e-9);
      expect(high).toBeGreaterThanOrEqual(middle - 1e-9);
      expect(score.interval(values)).toEqual([middle, low, high]);
    }),
    { numRuns: 20 },
  );
  expect(score.interval([[100], [100], [100]])).toEqual([100, 100, 100]);
});

const PRICE = { input: 1, output: 10, cacheRead: 100, cacheWrite5m: 1000, cacheWrite1h: 10_000 };

test("S8 every kind of token has its price", () => {
  const usage = {
    inputTokens: 1_000_000,
    outputTokens: 2_000_000,
    cacheReadInputTokens: 3_000_000,
    cacheCreationInputTokens: 9_000_000,
    cacheCreationEphemeral1hInputTokens: 5_000_000,
  };
  const result = (modelUsage: unknown) => [{ type: "result", modelUsage }];
  expect(score.priceOf(result({ a: usage }), PRICE)).toBe(54_321);
  expect(score.priceOf(result({ a: usage, b: usage }), PRICE)).toBe(108_642);
  for (const none of [[], result(undefined), result({})])
    expect(score.priceOf(none, PRICE)).toBeUndefined();
  for (const model of score.models())
    for (const value of Object.values(model.price).filter((one) => typeof one === "number"))
      expect(value).toBeGreaterThan(0);
});

test("S9 the home folder is hidden first, the work is shown last", () => {
  const args = agent.sandbox({
    home: "/home/a",
    work: "/home/a/runs/opus/a-task/with/work",
    workAt: "/home/a/app",
    readOnly: ["/home/a/.bun/bin/bun"],
    writable: [["/home/a/account", "/home/a/account"]],
    shownAs: [["/data/tools", "/home/a/tools"]],
    emptyFolders: ["/home/a/account/skills"],
    emptyFiles: ["/home/a/account/CLAUDE.md"],
    env: { KEY: "a-secret" },
  });
  const at = (path: string) => args.lastIndexOf(path);
  expect(args[args.indexOf("/home/a") - 1]).toBe("--tmpfs");
  const home = args.indexOf("/home/a");
  for (const path of ["/home/a/.bun/bin/bun", "/home/a/account", "/home/a/tools", "/home/a/app"])
    expect(args.indexOf(path)).toBeGreaterThan(home);
  expect(at("/home/a/account/skills")).toBeGreaterThan(at("/home/a/account"));
  expect(args[at("/home/a/account/skills") - 1]).toBe("--tmpfs");
  expect(args[at("/home/a/account/CLAUDE.md") - 1]).toBe("/dev/null");
  expect(args.join(" ")).not.toContain("a-secret");
  // The agent is not told the task, the model or the side by its folder.
  expect(args[args.indexOf("--chdir") + 1]).toBe("/home/a/app");
  expect(args.filter((one) => one.includes("a-task")).length).toBe(1);
});

test("S9 a work outside the hidden folders is refused", () => {
  const account = temporary();
  const refused = run(AGENT, ["opus-5.6", "/usr/share", "--account", account, "--print"]);
  expect(refused.code).toBe(2);
  expect(refused.out).toBe("");
});

test("S9 the settings of the harness name the model and hold no key", () => {
  for (const model of score.models().filter((one) => one.agent === "dsh")) {
    const patch = agent.harnessPatch(model);
    const [provider = "", name = ""] = model.model.split("/");
    expect(patch).toContain(`"model": "${name}"`);
    expect(patch).toContain(`"reasoningEffort": "high"`);
    expect(patch).toMatch(new RegExp(`"${provider}": \\{\\s*"apiKeyEnv": "[A-Z_]+"`));
  }
  for (const model of score.models()) expect(model.effort).toBe("high");
});

test("S10 the translated events keep the answer, the calls and the tokens", () => {
  const tokens = fc.nat({ max: 10_000 });
  void fc.assert(
    fc.property(fc.array(fc.tuple(tokens, tokens, tokens), { minLength: 1 }), (steps) => {
      const lines = steps.flatMap(([inputTokens, outputTokens, cacheReadTokens]) => [
        { type: "status", usage: { inputTokens, outputTokens, cacheReadTokens } },
        { type: "tool_call", callId: "c1", tool: "bash", input: { command: "ls" } },
        { type: "tool_result", callId: "c1", status: "completed", result: "src" },
      ]);
      const out = agent.translated([...lines, { type: "final", text: "done" }], "p/m");
      const last = out.at(-1);
      const sum = (index: 0 | 1 | 2) => steps.reduce((all, step) => all + step[index], 0);
      expect(last).toMatchObject({
        type: "result",
        is_error: false,
        result: "done",
        num_turns: steps.length,
        modelUsage: {
          "p/m": {
            inputTokens: sum(0),
            outputTokens: sum(1),
            cacheReadInputTokens: sum(2),
          },
        },
      });
      expect(out).toHaveLength(2 + 2 * steps.length);
      expect(JSON.stringify(out).split('"id":"c1"')).toHaveLength(1 + steps.length);
      expect(JSON.stringify(out).split('"tool_use_id":"c1"')).toHaveLength(1 + steps.length);
    }),
  );
  const failed = agent.translated([{ type: "final", reason: { kind: "error" } }], "p/m");
  expect(failed.at(-1)).toMatchObject({ type: "result", is_error: true });
  // An agent that stops without a last word has no result, so the run is repeated.
  expect(agent.translated([{ type: "tool_call", tool: "a" }], "p/m")).not.toContainEqual(
    expect.objectContaining({ type: "result" }),
  );
});
