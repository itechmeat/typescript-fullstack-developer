/**
 * Laws of maintenance/eval-agent.ts.
 *
 *   A1  The install before a run leaves no lockfile of another package manager: an agent
 *       would read it as a choice of the project.
 *   A2  With an address of a gateway every model of the harness is asked there, by its own name.
 *   A3  A work in a place that stays visible is refused, and so is Claude Code without a login.
 *   A4  Claude Code gets the prompt, its token and an empty account folder. Its events are there
 *       as soon as they are made, also when the run is ended from outside.
 *       Nothing of our own environment is there, and --print does not show the token. The agent does
 *       not start before the whole prompt is there.
 *   A5  The harness finds its settings in the new home and its key only in the environment.
 *   A6  When the work cannot be put back, the error names the folder where it lies.
 *
 * A3 to A6 run the program in the sandbox of the present system, with small programs in the place
 * of the agents, so nothing is asked and nothing is paid. Without a usable sandbox they are skipped
 * by name, and with SANDBOX_REQUIRED=1 they fail.
 */
import { afterAll, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import * as fc from "fast-check";

import type * as EvalAgent from "../maintenance/eval-agent.ts";
import type * as Sandbox from "../maintenance/sandbox.ts";
import type * as ScoreEvals from "../maintenance/score-evals.ts";

const ROOT = process.env["SKILL_ROOT"] ?? resolve(import.meta.dir, "..");
const AGENT = join(ROOT, "maintenance/eval-agent.ts");
/* oxlint-disable typescript/no-unsafe-type-assertion -- the paths are variables, so that a copy can be tested */
const { harnessPatch, installOf } = (await import(AGENT)) as typeof EvalAgent;
const { inSandbox } = (await import(join(ROOT, "maintenance/sandbox.ts"))) as typeof Sandbox;
const { models } = (await import(join(ROOT, "maintenance/score-evals.ts"))) as typeof ScoreEvals;
/* oxlint-enable typescript/no-unsafe-type-assertion */

const made: string[] = [];
afterAll(() => {
  for (const folder of made) rmSync(folder, { recursive: true, force: true });
});
function temporary(): string {
  const path = mkdtempSync(join(tmpdir(), "eval-agent-law-"));
  made.push(path);
  return path;
}
const cache = temporary();

const failure = await inSandbox({ work: temporary(), cache }, (box) => box.run(["true"])).then(
  ({ code, err }) => (code === 0 ? undefined : err),
  String,
);
const real = (name: string, law: () => Promise<void> | void) => {
  if (failure === undefined || process.env["SANDBOX_REQUIRED"] === "1") test(name, law);
  else test.skip(`${name} [skipped, no usable sandbox: ${failure.trim().split("\n")[0]}]`, law);
};

/** Starts eval-agent.ts with a program of ours as the agent, installed like a package. */
function start(
  agent: string,
  program: string,
  args: readonly string[],
  env = {},
  input: Blob | ReadableStream<Uint8Array> = new Blob(["the prompt"]),
) {
  const root = temporary();
  const bin = join(root, "bin");
  const file = join(root, "lib/node_modules/agent/main.js");
  mkdirSync(bin);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `#!/usr/bin/env bun\n${program}`);
  chmodSync(file, 0o755);
  symlinkSync(file, join(bin, agent));
  // Only what is named here, so that a login or key of the user cannot take part.
  const { HOME, TMPDIR = "/tmp", PATH } = process.env;
  return Bun.spawn([process.execPath, AGENT, ...args, "--cache", cache], {
    env: { HOME, TMPDIR, PATH: `${bin}:${PATH}`, OURS: "a value of ours", ...env },
    stdin: input,
    stdout: "pipe",
    stderr: "pipe",
  });
}
async function ended(child: ReturnType<typeof start>) {
  const [out, err, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { out, err, code };
}
function workWith(name: string): string {
  const work = temporary();
  writeFileSync(join(work, name), "");
  return work;
}

const LOCKS: Readonly<Record<string, string>> = {
  "bun.lock": "bun",
  "package-lock.json": "npm",
  "pnpm-lock.yaml": "pnpm",
  "yarn.lock": "yarn",
};

test("A1 a project is installed by the owner of its lockfile, or not at all", async () => {
  await fc.assert(
    fc.property(fc.subarray(Object.keys(LOCKS)), fc.boolean(), (locks, manifest) => {
      const work = mkdtempSync(join(tmpdir(), "install-of-"));
      try {
        for (const name of manifest ? [...locks, "package.json"] : locks)
          writeFileSync(join(work, name), "{}");
        const program = installOf(work)?.[0];
        if (!manifest) expect(program).toBeUndefined();
        else if (locks.length === 0) expect(program).toBe("bun");
        else if (program !== undefined) expect(locks.map((lock) => LOCKS[lock])).toContain(program);
        if (manifest && locks.some((lock) => lock === "bun.lock" || lock === "package-lock.json"))
          expect(program).toBeDefined();
      } finally {
        rmSync(work, { recursive: true, force: true });
      }
    }),
  );
});

test("A2 a gateway is asked for every model of the harness", () => {
  const all = models().filter(({ agent }) => agent === "dsh");
  expect(all.length).toBeGreaterThan(0);
  for (const model of all) {
    const name = model.model.split("/")[1] ?? "";
    const patch: unknown = JSON.parse(harnessPatch(model, "https://gateway.example"));
    expect(patch).toMatchObject([
      {
        id: "llm-pi-ai",
        config: {
          providers: {
            gateway: {
              apiKeyEnv: "DSH_GATEWAY_KEY",
              api: "anthropic-messages",
              baseURL: "https://gateway.example",
              models: [{ id: name, name, reasoningEfforts: { [model.effort]: model.effort } }],
            },
          },
        },
      },
      { config: { provider: "gateway", model: name, reasoningEffort: model.effort } },
      ...Array.from({ length: 5 }, () => ({})),
    ]);
    expect(harnessPatch(model)).not.toContain("gateway");
  }
});

real("A3 a visible work and a missing login are input errors", async () => {
  const visible = await ended(start("claude", "", ["opus-5.6", "/usr/share", "--print"]));
  expect(visible.err).toContain("/usr/share is not in a place that the sandbox hides");
  expect({ out: visible.out, code: visible.code }).toEqual({ out: "", code: 2 });

  const work = workWith("a.txt");
  const without = await ended(start("claude", "", ["opus-5.6", work]));
  expect(without.err).toContain("CLAUDE_CODE_OAUTH_TOKEN");
  expect({ out: without.out, code: without.code }).toEqual({ out: "", code: 2 });
  // A new folder has no login. On Linux only the agent notices that.
  const account = temporary();
  const args = ["opus-5.6", work, "--account", account];
  expect((await ended(start("claude", "", [...args, "--print"]))).code).toBe(0);
  if (process.platform === "darwin") {
    const { out, err, code } = await ended(start("claude", "", args));
    expect(err).toContain(`CLAUDE_CONFIG_DIR="${account}" claude, then /login`);
    expect({ out, code }).toEqual({ out: "", code: 2 });
  }
  const gateway = await ended(
    start("dsh", "", ["glm-5.3-flash", work], { DSH_GATEWAY_URL: "https://gateway.example" }),
  );
  expect(gateway.err).toContain("DSH_GATEWAY_KEY is not set");
  expect(gateway.code).toBe(2);
});

const SAYS = `
  const { readdirSync, writeFileSync } = require("node:fs");
  const { CLAUDE_CONFIG_DIR = "", CLAUDE_CODE_TMPDIR = "", CLAUDE_CODE_OAUTH_TOKEN, HOME } = process.env;
  writeFileSync("made.txt", "");
  writeFileSync(CLAUDE_CODE_TMPDIR + "/a", "");
  console.log(JSON.stringify({
    prompt: await Bun.stdin.text(),
    token: CLAUDE_CODE_OAUTH_TOKEN,
    own: CLAUDE_CONFIG_DIR.startsWith(HOME + "/"),
    account: readdirSync(CLAUDE_CONFIG_DIR),
    ours: process.env.OURS,
  }));`;
const TOKEN = { CLAUDE_CODE_OAUTH_TOKEN: "the-token" };
const SAID = { prompt: "the prompt", token: "the-token", own: true, account: [] };

real("A4 Claude Code gets the prompt, the token and an empty account", async () => {
  const work = workWith("a.txt");
  const { out, code } = await ended(start("claude", SAYS, ["opus-5.6", work], TOKEN));
  expect(JSON.parse(out)).toEqual(SAID);
  expect(code).toBe(0);
  expect(readdirSync(work).toSorted()).toEqual(["a.txt", "made.txt"]);
  const failed = start("claude", "process.exit(3)", ["opus-5.6", work], TOKEN);
  expect((await ended(failed)).code).toBe(1);
  const printed = await ended(start("claude", SAYS, ["opus-5.6", work, "--print"], TOKEN));
  expect(printed.out).toContain("bypassPermissions");
  expect(printed.out + printed.err).not.toContain("the-token");
});

real("A4 the agent starts when the whole prompt is there", async () => {
  // Claude Code gives up when nothing comes for 3 seconds.
  const program = `
    const began = performance.now();
    const prompt = await Bun.stdin.text();
    console.log(JSON.stringify({ prompt, waited: performance.now() - began > 1000 }));`;
  const input = new ReadableStream<Uint8Array>({
    async start(to) {
      to.enqueue(new TextEncoder().encode("the "));
      // Longer than the sandbox needs to start the agent.
      await Bun.sleep(4000);
      to.enqueue(new TextEncoder().encode("prompt"));
      to.close();
    },
  });
  const args = ["opus-5.6", workWith("a.txt")];
  const { out } = await ended(start("claude", program, args, TOKEN, input));
  expect(JSON.parse(out)).toEqual({ prompt: "the prompt", waited: false });
});

real("A4 the events are there when the run is ended from outside", async () => {
  const work = workWith("a.txt");
  const child = start("claude", `${SAYS}; setInterval(() => {}, 1000)`, ["opus-5.6", work], TOKEN);
  const reader = child.stdout.getReader();
  const first = new TextDecoder().decode((await reader.read()).value);
  expect(JSON.parse(first)).toEqual(SAID);
  child.kill("SIGTERM");
  expect(await child.exited).toBe(143);
  expect(readdirSync(work).toSorted()).toEqual(["a.txt", "made.txt"]);
});

real("A5 the harness finds its settings and its key", async () => {
  const program = `
    const profile = process.env.HOME + "/.dsh/profiles/headless/";
    const patch = await Bun.file(profile + "cordis.patch.yml").text();
    const text = JSON.stringify({
      prompt: await Bun.stdin.text(),
      key: process.env.DSH_GATEWAY_KEY,
      inFile: patch.includes("the-key"),
      gateway: patch.includes("https://gateway.example"),
      skills: require("node:fs").readdirSync(".agents/skills"),
    });
    console.log(JSON.stringify({ type: "final", text }));`;
  const work = workWith("a.txt");
  mkdirSync(join(work, ".claude/skills/one"), { recursive: true });
  mkdirSync(join(work, ".git/info"), { recursive: true });
  const { out, code } = await ended(
    start("dsh", program, ["glm-5.3-flash", work], {
      DSH_GATEWAY_URL: "https://gateway.example",
      DSH_GATEWAY_KEY: "the-key",
    }),
  );
  expect(code).toBe(0);
  const last: unknown = JSON.parse(out.trim().split("\n").at(-1) ?? "");
  const said = { prompt: "the prompt", key: "the-key", inFile: false, gateway: true };
  expect(last).toMatchObject({
    type: "result",
    is_error: false,
    result: JSON.stringify({ ...said, skills: ["one"] }),
  });
  expect(existsSync(join(work, ".agents/skills/one"))).toBe(true);
});

if (process.platform === "darwin")
  real("A6 the error names the folder of a work that is not back", async () => {
    const work = workWith("a.txt");
    const program = `
      console.log(process.env.HOME);
      while (!require("node:fs").existsSync("go")) await Bun.sleep(50);`;
    const child = start("claude", program, ["opus-5.6", work], TOKEN);
    const reader = child.stdout.getReader();
    const home = new TextDecoder().decode((await reader.read()).value).trim();
    made.push(home);
    mkdirSync(work);
    writeFileSync(join(work, "foreign.txt"), "");
    writeFileSync(join(home, "app/go"), "");
    expect(await new Response(child.stderr).text()).toContain(
      `eval-agent.ts: the work could not be put back to ${realpathSync(work)}`,
    );
    expect(await child.exited).toBe(1);
    expect(readdirSync(join(home, "app")).toSorted()).toEqual(["a.txt", "go"]);
    expect(readdirSync(work)).toEqual(["foreign.txt"]);
  });
