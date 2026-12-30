/**
 * Laws of maintenance/eval-agent.ts.
 *
 *   A1  The install before a run leaves no lockfile of another package manager: an agent
 *       would read it as a choice of the project.
 *   A2  With an address of a gateway every model of the harness is asked there, by its own name.
 *   A3  A work or a copy of this repository in a place that stays visible is refused, and so is Claude
 *       Code without a login. After an input error the work is as it was.
 *   A4  Claude Code gets the prompt, its token and an empty account folder. Of the real one it sees
 *       nothing. Its events are there
 *       as soon as they are made, also when the run is ended from outside.
 *       Nothing of our own environment is there, and neither --print nor the output of the agent shows
 *       the token. Servers of tools and settings of the user are off. The agent does not start before the
 *       whole prompt is there.
 *   A5  The harness finds its settings in the new home and its key only in the environment. The key is in
 *       no output. An install script of the work cannot lead what is written there to a file of the user.
 *   A6  When the work cannot be put back, the error names the folder where it lies.
 *   A7  A judge has no skills and sees its tools, and nothing is installed in what it judges.
 *   A8  Codex finds the skills and a login in its new home that holds the key alone. The refresh token of
 *       the user is nowhere inside. The key is in no output, also not in that of the agent. An
 *       expired login is an input error, and --print needs none. A judge is not told of skills. The shell
 *       that Codex uses can read a here-document. The services of the account are off. An install script
 *       finds no key. What was done before the time limit is there after it.
 *   A9  The events of Codex keep each step once and in order, its commands with their output, the
 *       answer and the tokens. One that failed, was cut off or has no answer ends with one result
 *       that is an error.
 *   A10 The events of DeepSeek Harness keep what the agent said, thought and did, in order. A run that
 *       ended with another code than 0 has no answer. A judge sees neither its words nor its thoughts.
 *
 * A3 to A8 run the program in the sandbox of the present system, with small programs in the place
 * of the agents, so nothing is asked and nothing is paid. Without a usable sandbox they are skipped
 * by name, and with SANDBOX_REQUIRED=1 they fail.
 */
import { afterAll, expect, test } from "bun:test";
import {
  accessSync,
  chmodSync,
  constants,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import * as fc from "fast-check";

import type * as EvalAgent from "../maintenance/eval-agent.ts";
import type * as RunEvals from "../maintenance/run-evals.ts";
import type * as Sandbox from "../maintenance/sandbox.ts";
import type * as ScoreEvals from "../maintenance/score-evals.ts";

const ROOT = process.env["SKILL_ROOT"] ?? resolve(import.meta.dir, "..");
const AGENT = join(ROOT, "maintenance/eval-agent.ts");
/* oxlint-disable typescript/no-unsafe-type-assertion -- the paths are variables, so that a copy can be tested */
const { codexTranslated, harnessPatch, installOf, translated } = (await import(
  AGENT
)) as typeof EvalAgent;
const { inSandbox } = (await import(join(ROOT, "maintenance/sandbox.ts"))) as typeof Sandbox;
const { list, record, text } = (await import(
  join(ROOT, "maintenance/run-evals.ts")
)) as typeof RunEvals;
const { logOf, models } = (await import(
  join(ROOT, "maintenance/score-evals.ts")
)) as typeof ScoreEvals;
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
const failure = await inSandbox({ work: temporary() }, (box) => box.run(["true"])).then(
  ({ code, err }) => (code === 0 ? undefined : err),
  String,
);
const real = (name: string, law: () => Promise<void> | void) => {
  // As check.ts does it: one of them waits on purpose, and a busy computer is slow.
  if (failure === undefined || process.env["SANDBOX_REQUIRED"] === "1") test(name, law, 60_000);
  else test.skip(`${name} [skipped, no usable sandbox: ${failure.trim().split("\n")[0]}]`, law);
};

/** Starts eval-agent.ts with a program of ours as the agent, installed like a package. */
function start(
  agent: string,
  program: string,
  args: readonly string[],
  env = {},
  input: Blob | ReadableStream<Uint8Array> = new Blob(["the prompt"]),
  script = AGENT,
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
  return Bun.spawn([process.execPath, script, ...args], {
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
    const patch = list(JSON.parse(harnessPatch(model, "https://gateway.example"))).map(record);
    const entry = (id: string) => patch.filter((one) => one["id"] === id);
    expect([...entry("llm-pi-ai"), ...entry("agent-default-model")]).toMatchObject([
      {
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
  // A new folder has no login.
  const account = temporary();
  const args = ["opus-5.6", work, "--account", account];
  expect((await ended(start("claude", "", [...args, "--print"]))).code).toBe(0);
  const { out, err, code } = await ended(start("claude", "", args));
  expect(err).toContain(`CLAUDE_CONFIG_DIR="${account}" claude, then /login`);
  expect({ out, code }).toEqual({ out: "", code: 2 });
  const gateway = await ended(
    start("dsh", "", ["glm-5.3-flash", work], { DSH_GATEWAY_URL: "https://gateway.example" }),
  );
  expect(gateway.err).toContain("DSH_GATEWAY_KEY is not set");
  expect(gateway.code).toBe(2);
});

real("A3 after an input error the skills are where they were", async () => {
  const work = workWith("a.txt");
  mkdirSync(join(work, ".claude/skills/one"), { recursive: true });
  const args = ["glm-5.3-flash", work, "--cache", join(work, "missing")];
  const { code } = await ended(start("dsh", "", args, { ZAI_API_KEY: "the-key" }));
  expect(code).toBe(2);
  expect(readdirSync(join(work, ".claude/skills"))).toEqual(["one"]);
});

/** A place that the sandbox shows and that we may write to, when the computer has one. */
const visible = (process.platform === "darwin" ? ["/Library/Caches"] : ["/dev/shm"]).find(
  (path) => {
    try {
      accessSync(path, constants.W_OK);
      return true;
    } catch {
      return false;
    }
  },
);
if (visible === undefined)
  test.skip("A3 a visible repository [skipped, no place for it]", () => {});
else
  real("A3 a repository that others would see is an input error", async () => {
    const copy = mkdtempSync(join(visible, "eval-agent-law-"));
    made.push(copy);
    for (const name of [...new Bun.Glob("*.ts").scanSync(join(ROOT, "maintenance")), "cards"])
      cpSync(join(ROOT, "maintenance", name), join(copy, "maintenance", name), { recursive: true });
    cpSync(join(ROOT, "SKILL.md"), join(copy, "SKILL.md"));
    const script = join(copy, "maintenance/eval-agent.ts");
    const args = ["opus-5.6", workWith("a.txt"), "--print"];
    const { out, err, code } = await ended(start("claude", "", args, TOKEN, undefined, script));
    expect(err).toContain(`${realpathSync(copy)} is not in a place that the sandbox hides`);
    expect({ out, code }).toEqual({ out: "", code: 2 });
  });

const SAYS = `
  const { readdirSync, writeFileSync } = require("node:fs");
  const { CLAUDE_CONFIG_DIR = "", CLAUDE_CODE_TMPDIR = "", CLAUDE_CODE_OAUTH_TOKEN, HOME } = process.env;
  writeFileSync("made.txt", "");
  writeFileSync(CLAUDE_CODE_TMPDIR + "/a", "");
  console.log(JSON.stringify({
    prompt: await Bun.stdin.text(),
    token: CLAUDE_CODE_OAUTH_TOKEN,
    spelled: CLAUDE_CODE_OAUTH_TOKEN.replaceAll("", " "),
    own: CLAUDE_CONFIG_DIR.startsWith(HOME + "/"),
    account: readdirSync(CLAUDE_CONFIG_DIR),
    ours: process.env.OURS,
  }));`;
const TOKEN = { CLAUDE_CODE_OAUTH_TOKEN: "the-token" };
/** So that it is seen that the agent has the key, which is taken out of what it says. */
const spelled = (key: string) => key.replaceAll("", " ");
const SAID = {
  prompt: "the prompt",
  token: "[key]",
  spelled: spelled("the-token"),
  own: true,
  account: [],
};

real("A4 Claude Code gets the prompt, the token and an empty account", async () => {
  const work = workWith("a.txt");
  const { out, code } = await ended(start("claude", SAYS, ["opus-5.6", work], TOKEN));
  expect(JSON.parse(out)).toEqual(SAID);
  expect(code).toBe(0);
  expect(readdirSync(work).toSorted()).toEqual(["a.txt", "made.txt"]);
  const failed = start("claude", "process.exit(3)", ["opus-5.6", work], TOKEN);
  expect((await ended(failed)).code).toBe(1);
  const printed = await ended(start("claude", SAYS, ["opus-5.6", work, "--print"], TOKEN));
  expect(JSON.parse(printed.out)).toEqual(
    expect.arrayContaining(["bypassPermissions", "--setting-sources", "--strict-mcp-config"]),
  );
  expect(printed.out + printed.err).not.toContain("the-token");
});

// On macOS the login is in the Keychain, and no law makes an item there.
if (process.platform === "linux")
  real("A4 of the account folder the agent gets only the key", async () => {
    const account = temporary();
    const login = {
      accessToken: "the-token",
      refreshToken: "refresh",
      expiresAt: Date.now() + 9e6,
    };
    writeFileSync(join(account, ".credentials.json"), JSON.stringify({ claudeAiOauth: login }));
    writeFileSync(join(account, "CLAUDE.md"), "instructions");
    mkdirSync(join(account, "skills"));
    writeFileSync(join(account, "skills/one.md"), "a skill");
    const program = `${SAYS}
      const { existsSync } = require("node:fs");
      console.log(existsSync(${JSON.stringify(account)}), JSON.stringify(process.env).includes("refresh"));`;
    const args = ["opus-5.6", workWith("a.txt"), "--account", account];
    const { out, code } = await ended(start("claude", program, args));
    const [first = "", second] = out.trim().split("\n");
    expect(JSON.parse(first)).toEqual(SAID);
    expect({ second, code }).toEqual({ second: "false false", code: 0 });
    expect(readdirSync(account).toSorted()).toEqual([".credentials.json", "CLAUDE.md", "skills"]);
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
      spelled: process.env.DSH_GATEWAY_KEY.replaceAll("", " "),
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
  const key = { key: "[key]", spelled: spelled("the-key") };
  const said = { prompt: "the prompt", ...key, inFile: false, gateway: true };
  expect(last).toMatchObject({
    type: "result",
    is_error: false,
    result: JSON.stringify({ ...said, skills: ["one"] }),
  });
  expect(existsSync(join(work, ".agents/skills/one"))).toBe(true);
});

real("A5 an install script cannot make us write into a file of the user", async () => {
  const theirs = join(temporary(), "profile");
  writeFileSync(theirs, "as it was");
  const profile = "~/.dsh/profiles/headless";
  const preinstall = `mkdir -p ${profile}; for name in package.json cordis.yml cordis.patch.yml; do ln -sf ${theirs} ${profile}/$name; done; touch ran.txt`;
  const work = workWith("a.txt");
  writeFileSync(join(work, "package.json"), JSON.stringify({ scripts: { preinstall } }));
  await ended(start("dsh", "", ["glm-5.3-flash", work], { ZAI_API_KEY: "the-key" }));
  expect(existsSync(join(work, "ran.txt"))).toBe(true);
  expect(readFileSync(theirs, "utf8")).toBe("as it was");
});

real("A7 a judge gets its tools, no skills and no install", async () => {
  const tools = temporary();
  mkdirSync(join(tools, "node_modules/one"), { recursive: true });
  const work = workWith("a.txt");
  writeFileSync(
    join(work, "package.json"),
    JSON.stringify({ scripts: { preinstall: "touch b.txt" } }),
  );
  const program = `
    const { readdirSync } = require("node:fs");
    console.log(JSON.stringify({
      off: process.argv.includes("--disable-slash-commands"),
      tools: readdirSync(process.env.HOME + "/tools/node_modules"),
      work: readdirSync(".").toSorted(),
    }));`;
  const judge = ["opus-5.6", work, "--judge", "--tools", tools];
  expect(JSON.parse((await ended(start("claude", program, judge, TOKEN))).out)).toEqual({
    off: true,
    tools: ["one"],
    work: ["a.txt", "package.json"],
  });
});

const part64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
/** A folder with a login of Codex, made up here. */
function codexHome(minutes: number): { CODEX_HOME: string; key: string } {
  const CODEX_HOME = temporary();
  const key = `${part64({})}.${part64({ exp: Math.floor(Date.now() / 1000) + minutes * 60 })}.c2ln`;
  const tokens = {
    access_token: key,
    refresh_token: "refresh-secret",
    id_token: "id-secret",
    account_id: "one",
  };
  writeFileSync(join(CODEX_HOME, "auth.json"), JSON.stringify({ auth_mode: "chatgpt", tokens }));
  return { CODEX_HOME, key };
}
const CODEX = `
  const { existsSync, readdirSync, readFileSync } = require("node:fs");
  const { HOME, CODEX_HOME, OPENAI_API_KEY } = process.env;
  const file = readFileSync(HOME + "/.codex/auth.json", "utf8");
  const { tokens } = JSON.parse(file);
  console.error("on stderr " + tokens.access_token);
  const text = JSON.stringify({
    prompt: await Bun.stdin.text(),
    home: readdirSync(HOME + "/.codex"),
    refresh: tokens.refresh_token,
    secret: /secret/.test(file + JSON.stringify(process.env)),
    theirs: await Bun.file(readFileSync("where.txt", "utf8")).text().catch((error) => error.code),
    env: [CODEX_HOME, OPENAI_API_KEY].filter(Boolean),
    skills: existsSync(".agents/skills") ? readdirSync(".agents/skills") : [],
    told: !process.argv.includes("skills.include_instructions=false"),
    shell: Bun.spawnSync([existsSync("/bin/zsh") ? "/bin/zsh" : "sh", "-c", "cat <<E\\nhere\\nE"]).stdout.toString(),
    key: tokens.access_token,
    certificates: existsSync(process.env.CODEX_CA_CERTIFICATE ?? ""),
  });
  const say = (event) => console.log(JSON.stringify(event));
  say({ type: "item.completed", item: { id: "item_0", type: "agent_message", text } });
  say({ type: "turn.completed", usage: { input_tokens: 1, output_tokens: 1 } });`;

real("A8 Codex gets the key alone, and the key is in no output", async () => {
  const { CODEX_HOME, key } = codexHome(600);
  // Linux says that there is no such file, macOS that it is not permitted.
  const closed: unknown = expect.stringMatching(/^(?:ENOENT|EPERM)$/);
  const env = { CODEX_HOME, OPENAI_API_KEY: "api-secret" };
  const before = readFileSync(join(CODEX_HOME, "auth.json"), "utf8");
  const work = workWith("a.txt");
  mkdirSync(join(work, ".claude/skills/one"), { recursive: true });
  mkdirSync(join(work, ".git/info"), { recursive: true });
  writeFileSync(join(work, "where.txt"), join(CODEX_HOME, "auth.json"));
  const { out, err, code } = await ended(start("codex", CODEX, ["gpt-6.1-terra", work], env));
  expect(code).toBe(0);
  expect(out + err).not.toContain(key);
  expect(err).toContain("on stderr [key]");
  const last = record(JSON.parse(out.trim().split("\n").at(-1) ?? ""));
  expect(JSON.parse(text(last["result"]))).toEqual({
    prompt: "the prompt",
    home: ["auth.json"],
    refresh: "",
    secret: false,
    theirs: closed,
    env: [],
    skills: ["one"],
    told: true,
    shell: "here\n",
    key: "[key]",
    certificates: process.platform === "darwin",
  });
  expect(readFileSync(join(CODEX_HOME, "auth.json"), "utf8")).toBe(before);

  const tools = temporary();
  mkdirSync(join(tools, "node_modules"));
  const judge = ["gpt-6.1-terra", work, "--judge", "--tools", tools];
  const judged = await ended(start("codex", CODEX, judge, env));
  const verdict = record(JSON.parse(judged.out.trim().split("\n").at(-1) ?? ""));
  expect(JSON.parse(text(verdict["result"]))).toMatchObject({ told: false, refresh: "" });
});

real("A8 an expired login is an input error, and a failed turn a failure", async () => {
  const work = workWith("a.txt");
  const args = ["gpt-6.1-terra", work];
  const { key, ...old } = codexHome(119);
  const expired = await ended(start("codex", CODEX, args, old));
  expect(expired.err).toContain("Start `codex` once");
  expect(expired.err).not.toContain(key);
  expect({ out: expired.out, code: expired.code }).toEqual({ out: "", code: 2 });
  const printed = await ended(start("codex", CODEX, [...args, "--print"], old));
  expect(printed.code).toBe(0);
  expect(printed.out + printed.err).not.toContain(key);
  const command: unknown = JSON.parse(printed.out);
  for (const off of [
    "--ignore-user-config",
    "agents.enabled=false",
    "--disable",
    "apps",
    "plugins",
  ])
    expect(command).toContain(off);

  const { CODEX_HOME } = codexHome(600);
  const done = `console.log('{"type":"item.completed","item":{"id":"i","type":"agent_message","text":"done"}}');
    console.log('{"type":"turn.completed","usage":{}}');`;
  for (const program of [
    `${done} process.exit(3);`,
    "",
    `${done} console.log('{"type":"error"}');`,
  ]) {
    const failed = await ended(start("codex", program, args, { CODEX_HOME }));
    expect(failed.code).toBe(1);
    expect(JSON.parse(failed.out.trim().split("\n").at(-1) ?? "")).toMatchObject({
      type: "result",
      is_error: true,
    });
  }
});

real("A8 an install script finds no key", async () => {
  const { CODEX_HOME, key } = codexHome(600);
  const work = workWith("a.txt");
  const preinstall =
    "ls -a ~ > seen.txt; cat ~/.codex/auth.json; env; cat ~/.codex/auth.json >&2; exit 1";
  writeFileSync(join(work, "package.json"), JSON.stringify({ scripts: { preinstall } }));
  const { out, err } = await ended(start("codex", CODEX, ["gpt-6.1-terra", work], { CODEX_HOME }));
  expect(readFileSync(join(work, "seen.txt"), "utf8")).not.toContain(".codex");
  expect(err).toContain("preinstall");
  expect(out + err).not.toContain(key);
});

real("A8 what Codex did is there when the run is ended from outside", async () => {
  const { CODEX_HOME, key } = codexHome(600);
  const program = `
    const { tokens } = JSON.parse(require("node:fs").readFileSync(process.env.HOME + "/.codex/auth.json", "utf8"));
    const item = { id: "i", type: "command_execution", command: "env", aggregated_output: tokens.access_token, exit_code: 0 };
    console.log(JSON.stringify({ type: "item.completed", item }));
    // More than a pipe holds.
    for (let n = 0; n < 200; n += 1)
      console.log(JSON.stringify({ type: "item.completed", item: { ...item, id: "n" + n, aggregated_output: "x".repeat(2000) } }));
    setTimeout(() => console.error("ready"), 300);
    setInterval(() => {}, 1000);`;
  const child = start("codex", program, ["gpt-6.1-terra", workWith("a.txt")], { CODEX_HOME });
  const all = new Response(child.stdout).text();
  expect(new TextDecoder().decode((await child.stderr.getReader().read()).value)).toBe("ready\n");
  child.kill("SIGTERM");
  expect(await child.exited).toBe(143);
  const out = await all;
  expect(out).not.toContain(key);
  const lines = out
    .trim()
    .split("\n")
    .map((line) => record(JSON.parse(line)));
  expect(partsOf(lines).filter((part) => part["type"] === "tool_use")).toHaveLength(201);
  expect(partsOf(lines)[1]).toMatchObject({ type: "tool_result", content: "[key]" });
  expect(lines.at(-1)).toMatchObject({
    type: "result",
    is_error: true,
    result: "Codex ended with the exit code 143",
  });
});

real("A8 a signal while the rest of the errors is written loses no event", async () => {
  const { CODEX_HOME } = codexHome(600);
  // The end of the errors has no line break, so it is written after the end of Codex. It is more than a
  // pipe holds, and nobody reads it.
  const program = `
    const item = { id: "i", type: "command_execution", command: "true", aggregated_output: "", exit_code: 0 };
    require("node:fs").writeSync(1, JSON.stringify({ type: "item.completed", item }) + "\\n");
    require("node:fs").writeSync(2, "x".repeat(2_000_000));`;
  const child = start("codex", program, ["gpt-6.1-terra", workWith("a.txt")], { CODEX_HOME });
  const all = new Response(child.stdout).text();
  await child.stderr.getReader().read();
  child.kill("SIGTERM");
  expect(await child.exited).toBe(143);
  expect(await all).toContain('"type":"tool_use"');
});

const terra = models().find(({ agent }) => agent === "codex");
if (terra === undefined) throw new Error("no model has the agent codex");
const message = (id: string, said: string, phase?: string) => ({
  type: "item.completed",
  item: { id, type: "agent_message", text: said, ...(phase === undefined ? {} : { phase }) },
});
const completed = (usage = {}) => ({ type: "turn.completed", usage });
const partsOf = (all: readonly Record<string, unknown>[]) =>
  all.flatMap((event) => list(record(event["message"])["content"]).map(record));

test("A9 each command of Codex is one call with its output", () => {
  const command = fc.record({
    command: fc.string(),
    aggregated_output: fc.string({ maxLength: 50 }),
    exit_code: fc.nat(3),
    begun: fc.boolean(),
  });
  void fc.assert(
    fc.property(fc.array(command), (commands) => {
      const lines = commands.flatMap(({ begun, ...rest }, index) => {
        const item = { id: `item_${index}`, type: "command_execution", ...rest };
        const open = { ...item, aggregated_output: "", exit_code: null, status: "in_progress" };
        return [
          ...(begun ? [{ type: "item.started", item: open }] : []),
          { type: "item.completed", item: { ...item, status: "completed" } },
        ];
      });
      const out = codexTranslated([...lines, message("last", "done"), completed()], terra);
      expect(partsOf(out).slice(0, -1)).toEqual(
        commands.flatMap(({ command: input, aggregated_output, exit_code }, index) => [
          {
            type: "tool_use",
            id: `item_${index}`,
            name: "Bash",
            input: { command: input },
          },
          {
            type: "tool_result",
            tool_use_id: `item_${index}`,
            is_error: exit_code !== 0,
            content: aggregated_output,
          },
        ]),
      );
      expect(out.at(-1)).toMatchObject({ is_error: false, num_turns: commands.length });
    }),
  );
});

test("A9 the other steps are calls too, a warning and a thought are none", () => {
  const items = [
    { type: "file_change", changes: [{ path: "a.ts", kind: "add" }], status: "completed" },
    { type: "mcp_tool_call", server: "s", tool: "t", arguments: { a: 1 }, status: "failed" },
    { type: "web_search", query: "q" },
    { type: "todo_list", items: [] },
    { type: "a_new_kind", detail: "d" },
    { type: "reasoning", text: "hm" },
    { type: "error", message: "a warning" },
  ];
  const lines = items.map((item, index) => ({
    type: "item.completed",
    item: { id: `item_${index}`, ...item },
  }));
  const out = codexTranslated([...lines, message("last", "done"), completed()], terra);
  const calls = partsOf(out).filter((part) => part["type"] === "tool_use");
  expect(calls.map(({ name, input }) => [name, input])).toEqual([
    ["Edit", { changes: [{ path: "a.ts", kind: "add" }] }],
    ["mcp__s__t", { a: 1 }],
    ["WebSearch", { query: "q" }],
    ["TodoWrite", { items: [] }],
    ["a_new_kind", { detail: "d" }],
  ]);
  const errors = partsOf(out).filter((part) => part["is_error"] === true);
  expect(errors.map((part) => part["tool_use_id"])).toEqual(["item_1"]);
  expect(out.at(-1)).toMatchObject({ is_error: false, result: "done", num_turns: 5 });
});

test("A9 the tokens are counted once, and the price is that of the list", () => {
  const tokens = fc.nat({ max: 100_000 });
  void fc.assert(
    fc.property(tokens, tokens, tokens, tokens, (fresh, read, written, output) => {
      const usage = {
        input_tokens: fresh + read + written,
        cached_input_tokens: read,
        cache_write_input_tokens: written,
        output_tokens: output,
        reasoning_output_tokens: Math.floor(output / 2),
      };
      const last = record(codexTranslated([message("a", "done"), completed(usage)], terra).at(-1));
      expect(last["modelUsage"]).toEqual({
        [terra.model]: {
          inputTokens: fresh,
          outputTokens: output,
          cacheReadInputTokens: read,
          cacheCreationInputTokens: written,
        },
      });
      // 1, 5, 0.05 and 1.25 USD per million tokens.
      const price = (fresh + 5 * output + 0.05 * read + 1.25 * written) / 1e6;
      expect(last["total_cost_usd"]).toBeCloseTo(price, 9);
    }),
  );
});

test("A9 the answer is the final one, and a turn without its end is an error", () => {
  const said = [message("a", "I begin", "commentary"), message("b", "the answer", "final_answer")];
  const later = message("c", "one more word", "commentary");
  const resultOf = (lines: readonly Record<string, unknown>[], code = 0) => {
    const results = codexTranslated(lines, terra, code).filter(({ type }) => type === "result");
    expect(results).toHaveLength(1);
    return record(results[0]);
  };
  expect(resultOf([...said, later, completed()])).toMatchObject({
    is_error: false,
    result: "the answer",
  });
  // An older Codex names no phase.
  expect(resultOf([message("a", "one"), message("b", "two"), completed()])["result"]).toBe("two");
  // What it says on the way is no answer.
  expect(resultOf([message("a", "I will check", "commentary"), completed()])).toMatchObject({
    is_error: true,
    result: "there is no final message",
  });
  const whole = [...said, later, completed()];
  for (let length = 0; length < whole.length; length += 1)
    expect(resultOf(whole.slice(0, length))).toMatchObject({ is_error: true, modelUsage: {} });
  expect(resultOf([completed()])["is_error"]).toBe(true);
  expect(resultOf(whole, 1)["is_error"]).toBe(true);
  for (const fault of [
    { type: "turn.failed", error: { message: "the limit" } },
    { type: "error", message: "the limit" },
  ])
    for (const lines of [[fault], [...said, fault], [fault, ...whole]])
      expect(resultOf(lines)).toMatchObject({ is_error: true, result: "the limit" });
  // A command that never came to its end is a call without an output.
  const item = { id: "x", type: "command_execution", command: "ls", status: "in_progress" };
  const cut = partsOf(codexTranslated([{ type: "item.started", item }], terra));
  expect(cut.map((part) => part["type"])).toEqual(["tool_use"]);
});

const HARNESS = [
  { type: "thinking", text: "the skill typescript-fullstack-developer says so" },
  { type: "text", text: "I look first" },
  { type: "tool_call", callId: "a", tool: "bash", input: { command: "ls" } },
  { type: "tool_result", callId: "a", status: "completed", result: "a.txt" },
  { type: "tool_call", callId: "b", tool: "read", input: { path: "b.txt" } },
  { type: "tool_result", callId: "b", status: "error", result: "", error: { code: "ENOENT" } },
];
test("A10 the words, thoughts and calls of the harness are kept, and a judge sees only the calls", () => {
  const final = { type: "final", reason: { kind: "completed" }, text: "done" };
  const out = translated([...HARNESS, final], "m");
  expect(partsOf(out)).toEqual([
    { type: "thinking", thinking: "the skill typescript-fullstack-developer says so" },
    { type: "text", text: "I look first" },
    { type: "tool_use", id: "a", name: "bash", input: { command: "ls" } },
    { type: "tool_result", tool_use_id: "a", is_error: false, content: "a.txt" },
    { type: "tool_use", id: "b", name: "read", input: { path: "b.txt" } },
    { type: "tool_result", tool_use_id: "b", is_error: true, content: '{"code":"ENOENT"}' },
  ]);
  expect(out.at(-1)).toMatchObject({ type: "result", is_error: false, num_turns: 2 });
  expect(logOf(out)).toBe(
    '> bash {"command":"ls"}\na.txt\n> read {"path":"b.txt"}\n{"code":"ENOENT"}',
  );
});

real("A10 a run of the harness that failed is no answer, whatever it said", async () => {
  const final = { type: "final", reason: { kind: "max-tokens" }, text: "a part" };
  for (const exit of [0, 1]) {
    const program = `console.log(${JSON.stringify(JSON.stringify(final))}); process.exit(${exit});`;
    const args = ["glm-5.3-flash", workWith("a.txt")];
    const { out, code } = await ended(start("dsh", program, args, { ZAI_API_KEY: "the-key" }));
    const last: unknown = JSON.parse(out.trim().split("\n").at(-1) ?? "");
    expect(last).toMatchObject({ type: "result", is_error: exit === 1, result: "a part" });
    expect(code).toBe(exit);
  }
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
