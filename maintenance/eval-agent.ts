#!/usr/bin/env bun
/**
 * For maintainers of the skill: starts one agent in a sandbox for run-evals.ts and
 * score-evals.ts. It is the command that stands behind their "--".
 *
 *   bun maintenance/eval-agent.ts <model> <folder> [--account <folder>] [--cache <folder>]
 *       [--judge --tools <folder>] [--print]
 *
 * <model> is a key of maintenance/cards/models.json. That file names the agent, the model
 * and the effort, so every run of a model has the same. <folder> is the work. The prompt
 * comes from the input. The output is the events of
 * `claude -p --output-format stream-json --verbose`, also for the other agents.
 *
 * The sandbox is that of maintenance/sandbox.ts, on Linux and on macOS. The agent sees the system
 * read-only, the work, the programs it needs and Chromium of Playwright. Its home folder is a new
 * one: this repository, other skills, other runs and the secrets of the user are not there.
 * So this repository and the work have to be in a place that the sandbox hides. The network stays
 * open, because the agent has to reach its model. Before each start Bun and Node.js are tried
 * inside: an agent without them would do a poor job and nobody would see why.
 *
 * The one secret that the agent has is the key it works with. It can read it and send it away, so use
 * keys that were made for the evaluation, with a limit on what they can spend, and withdraw them
 * afterwards. The key of a login of Claude Code ends by itself after some hours. That of
 * `claude setup-token` and those of the harness do not. The key is taken out of all that this program
 * prints. What the agent writes into a file of the work stays as it is.
 *
 * claude   Claude Code. It needs an account folder with a login, --account or CLAUDE_CONFIG_DIR.
 *          maintenance/claude-login.ts reads it outside, and the agent gets a key that lasts some
 *          hours and an empty account folder. For a key that ends in less than 40 minutes a renewal
 *          is tried before, by one short question to the smallest model. With
 *          CLAUDE_CODE_OAUTH_TOKEN in the environment, made by `claude setup-token`, the agent gets
 *          that token, and --account is not used. The settings of the user are not read.
 * dsh      DeepSeek Harness with a home that is made here for each run. The key of the
 *          provider comes from the environment: OPENCODE_API_KEY or ZAI_API_KEY. With
 *          DSH_GATEWAY_URL every model of this agent is asked at that address instead, which has to
 *          speak the Messages API, with the key DSH_GATEWAY_KEY.
 *
 * codex    Codex with the ChatGPT login of the user. maintenance/codex-login.ts reads it outside, from
 *          $CODEX_HOME or ~/.codex. The new home gets an auth.json with the key alone, which lasts some
 *          days, and never the refresh token. A key that ends in less than 2 hours is an input error. An
 *          API key is not used. The sandbox of Codex is off, because it runs inside ours and macOS does
 *          not nest two of them. Its settings of the user are not read. Its apps and plugins are off:
 *          they would bring the connected services of the account. Its helpers are off, as those of the
 *          harness are.
 *
 * --judge   for a judge: the skills of the work are off and --tools is shown as ~/tools.
 *           That folder needs @electric-sql/pglite, fast-check and playwright-core in its
 *           node_modules.
 * --cache   a cache of Bun to begin with. Each run gets a copy of its own, so that none finds what
 *           another one left. Without it each run begins with an empty one.
 * --print   prints the command of the agent as JSON and starts nothing.
 *
 * The packages of the work are installed before the agent starts, by the package manager
 * whose lockfile is there, else by Bun. A lockfile of Bun in a project of npm would tell the
 * agent a choice that nobody made. With a lockfile of pnpm or Yarn nothing is installed. The
 * install has a sandbox of its own, in which no key ever is, because it runs scripts of the packages.
 * The time counts, on both sides alike.
 *
 * Exit codes:
 *   0  the agent answered. Claude Code can end with 0 and an error in its result, so read that too
 *   1  the agent failed, or the work could not be put back to its place. The error names the folder
 *      where it lies, and nothing of it is deleted
 *   2  input error: an unknown model or system, a missing folder, program, login or key, a place
 *      that the sandbox does not hide, or Bun or Node.js do not start inside
 *   129, 130, 143  ended by SIGHUP, SIGINT or SIGTERM, after the work was put back
 *
 * It starts an agent, which costs money or quota, and writes to the work and a folder for
 * temporary files. A renewal of the login writes to the account folder.
 */

import { existsSync, mkdirSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";

import { keyOf } from "./claude-login.ts";
import { codexLogin } from "./codex-login.ts";
import { events, InputError, number, record, text } from "./run-evals.ts";
import { inSandbox, isHidden, NotBack, systemOf } from "./sandbox.ts";
import type { Box } from "./sandbox.ts";
import { models, priceOf } from "./score-evals.ts";
import type { Model } from "./score-evals.ts";

const USAGE = `Usage: bun maintenance/eval-agent.ts <model> <folder> [--account <folder>] [--cache <folder>] [--judge --tools <folder>] [--print]

Starts one agent in a sandbox. The prompt comes from the input, the events go to the output.

Exit codes: 0 the agent answered, 1 it failed or the work is not back at its place, 2 input error.`;

const KEYS = new Map([
  ["opencode-go", "OPENCODE_API_KEY"],
  ["zai", "ZAI_API_KEY"],
]);
const TOKEN = "CLAUDE_CODE_OAUTH_TOKEN";
const GATEWAY = "DSH_GATEWAY_URL";
const GATEWAY_KEY = "DSH_GATEWAY_KEY";

/** The value of a variable of the environment; an empty one counts as missing. */
const fromEnv = (name: string): string | undefined => process.env[name] || undefined;

type Json = Record<string, unknown>;

interface Options {
  readonly model: Model;
  readonly work: string;
  readonly account: string | undefined;
  readonly cache: string | undefined;
  readonly judge: boolean;
  readonly tools: string | undefined;
  readonly print: boolean;
}

const off = (id: string, plugin: string) => ({
  id,
  name: `@deepseek-ai/dsh-${plugin}`,
  disabled: true,
});

/** The command that installs the packages of a work without leaving a second lockfile there. */
export function installOf(work: string): string[] | undefined {
  const has = (name: string): boolean => existsSync(join(work, name));
  if (!has("package.json")) return undefined;
  if (has("bun.lock")) return ["bun", "install"];
  if (has("package-lock.json")) return ["npm", "ci", "--no-audit", "--no-fund"];
  return has("pnpm-lock.yaml") || has("yarn.lock") ? undefined : ["bun", "install"];
}

/**
 * The settings of DeepSeek Harness: the model, patience with a busy provider, no helpers, no
 * telemetry. With the address of a gateway the model is asked there.
 */
export function harnessPatch(model: Model, gateway?: string): string {
  const [own = "", name = ""] = model.model.split("/");
  const provider = gateway === undefined ? own : "gateway";
  const retry = { initialDelayMs: 2000, maxDelayMs: 90_000, jitterRatio: 0.3 };
  const at = {
    api: "anthropic-messages",
    baseURL: gateway,
    models: [{ id: name, name, reasoningEfforts: { [model.effort]: model.effort } }],
  };
  const patch = [
    {
      id: "llm-pi-ai",
      name: "@deepseek-ai/dsh-llm-pi-ai",
      config: {
        providers: {
          [provider]: {
            apiKeyEnv: gateway === undefined ? KEYS.get(own) : GATEWAY_KEY,
            ...(gateway === undefined ? {} : at),
            retryPolicy: { mode: "normal", maxRetries: 12, backoff: retry },
          },
        },
      },
    },
    {
      id: "agent-default-model",
      name: "@deepseek-ai/dsh-agent-default-model",
      config: { provider, model: name, reasoningEffort: model.effort },
    },
    off("tool-subagent", "tool-subagent"),
    off("tool-subagent-fork", "tool-subagent"),
    off("tool-workflow", "tool-workflow"),
    { id: "session-log-deepseek", config: { enabled: false } },
    { id: "session-telemetry-otel", config: { mode: "DISABLED" } },
  ];
  // JSON is YAML.
  return JSON.stringify(patch, null, 2);
}

/**
 * Translates the events of DeepSeek Harness. The last one carries the sum of the tokens. It is an error when
 * the harness ended with another code than 0, as it does for every turn that did not come to its end.
 */
export function translated(lines: readonly Json[], model: string, code = 0): Json[] {
  const sum = {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadInputTokens: 0,
    cacheCreationInputTokens: 0,
  };
  let turns = 0;
  const out: Json[] = [{ type: "system", subtype: "init", model }];
  for (const line of lines) {
    const usage = record(line["usage"]);
    sum.inputTokens += number(usage["inputTokens"]);
    sum.outputTokens += number(usage["outputTokens"]);
    sum.cacheReadInputTokens += number(usage["cacheReadTokens"]);
    sum.cacheCreationInputTokens += number(usage["cacheWriteTokens"]);
    const say = (type: string, part: Json) => out.push({ type, message: { content: [part] } });
    if (line["type"] === "text") say("assistant", { type: "text", text: text(line["text"]) });
    else if (line["type"] === "thinking")
      say("assistant", { type: "thinking", thinking: text(line["text"]) });
    else if (line["type"] === "tool_call") {
      turns += 1;
      say("assistant", {
        type: "tool_use",
        id: line["callId"],
        name: line["tool"],
        input: line["input"],
      });
    } else if (line["type"] === "tool_result") {
      const result = line["result"] || line["error"] || "";
      const content = typeof result === "string" ? result : JSON.stringify(result);
      say("user", {
        type: "tool_result",
        tool_use_id: line["callId"],
        is_error: line["status"] !== "completed",
        content: content.slice(0, 3000),
      });
    } else if (line["type"] === "final") {
      const answer = text(line["text"]);
      out.push({
        type: "result",
        is_error: code !== 0 || record(line["reason"])["kind"] === "error" || answer === "",
        result: answer || JSON.stringify(line["reason"] ?? null),
        num_turns: turns,
        modelUsage: { [model]: sum },
      });
    }
  }
  return out;
}

/** The tool that a finished or begun step of Codex stands for, with its input. */
function codexCall(item: Json): { name: string; input: unknown } {
  const { id: _id, type, status: _status, ...rest } = item;
  switch (type) {
    case "command_execution":
      return { name: "Bash", input: { command: item["command"] } };
    case "file_change":
      return { name: "Edit", input: { changes: item["changes"] } };
    case "mcp_tool_call":
      return {
        name: `mcp__${text(item["server"])}__${text(item["tool"])}`,
        input: item["arguments"],
      };
    case "web_search":
      return { name: "WebSearch", input: rest };
    case "todo_list":
      return { name: "TodoWrite", input: rest };
    default:
      return { name: text(type), input: rest };
  }
}

/** What came back from a step of Codex, or undefined while it is not at its end. */
function codexResult(item: Json): Json | undefined {
  const status = item["status"];
  if (status === "in_progress") return undefined;
  const code = item["exit_code"];
  const failed = typeof code === "number" ? code !== 0 : false;
  const said = item["aggregated_output"] ?? item["error"] ?? item["result"] ?? status ?? "";
  return {
    type: "tool_result",
    tool_use_id: item["id"],
    is_error: failed || status === "failed" || status === "declined",
    content: (typeof said === "string" ? said : JSON.stringify(said)).slice(0, 3000),
  };
}

/**
 * Translates the events of `codex exec --json`. There is always one result at the end. It is an error
 * when Codex named one or ended with another code than 0, when the turn did not come to its end, or when
 * there is no answer. What it says on the way is none.
 */
export function codexTranslated(lines: readonly Json[], model: Model, code = 0): Json[] {
  // A step comes several times, begun, changed and completed. The last one has all of it.
  const steps = new Map<unknown, Json>();
  let usage: Json | undefined;
  let error: string | undefined;
  for (const line of lines) {
    const item = record(line["item"]);
    if (text(item["type"]) !== "") steps.set(item["id"], item);
    if (line["type"] === "turn.completed") usage = record(line["usage"]);
    if (line["type"] === "turn.failed") error = text(record(line["error"])["message"]) || "failed";
    if (line["type"] === "error") error = text(line["message"]) || "failed";
  }
  const out: Json[] = [{ type: "system", subtype: "init", model: model.model }];
  const say = (type: string, part: Json) => out.push({ type, message: { content: [part] } });
  const messages: Json[] = [];
  let turns = 0;
  for (const [id, item] of steps) {
    if (item["type"] === "agent_message") {
      messages.push(item);
      say("assistant", { type: "text", text: text(item["text"]) });
    } else if (item["type"] === "reasoning") {
      say("assistant", { type: "thinking", thinking: text(item["text"]) });
    } else if (item["type"] === "error") {
      // A warning of Codex. The run goes on after it.
      out.push({ type: "system", subtype: "warning", text: text(item["message"]) });
    } else {
      turns += 1;
      say("assistant", { type: "tool_use", id, ...codexCall(item) });
      const result = codexResult(item);
      if (result !== undefined) say("user", result);
    }
  }
  // An older Codex names no phase, and its last message is the answer.
  const hasPhases = messages.some((one) => text(one["phase"]) !== "");
  const last = messages.findLast((one) => !hasPhases || one["phase"] === "final_answer");
  const answer = text(last?.["text"]);
  if (code !== 0) error ??= `Codex ended with the exit code ${code}`;
  if (usage === undefined) error ??= "the turn did not come to its end";
  if (answer === "") error ??= "there is no final message";
  const read = number(usage?.["cached_input_tokens"]);
  const written = number(usage?.["cache_write_input_tokens"]);
  const tokens = {
    inputTokens: Math.max(number(usage?.["input_tokens"]) - read - written, 0),
    // Those of the reasoning are a part of them.
    outputTokens: number(usage?.["output_tokens"]),
    cacheReadInputTokens: read,
    cacheCreationInputTokens: written,
  };
  const result = {
    type: "result",
    is_error: error !== undefined,
    result: error ?? answer,
    num_turns: turns,
    modelUsage: usage === undefined ? {} : { [model.model]: tokens },
  };
  // Codex names no price, so it is that of the list.
  out.push({ ...result, total_cost_usd: priceOf([result], model.price) ?? 0 });
  return out;
}

/** How an agent is started: what its sandbox shows, and what is made there before. */
interface Agent {
  readonly program: string;
  readonly command: readonly string[];
  /** Folders beside the program that it needs, by the name of their link in the home. */
  readonly links?: Readonly<Record<string, string>>;
  /** The key it works with. The agent can read it, but it must not be in the output. */
  readonly secret: string;
  /**
   * Prepares the home and returns what the environment needs beside the usual. Only for a home in which
   * nothing ran yet: it writes from outside, and would follow a link that was put there.
   */
  readonly prepare: (box: Box) => Record<string, string>;
  /** Makes the events of Claude Code of its output. Without it they are that already. */
  readonly translate?: (lines: readonly Json[], code: number) => Json[];
}

async function claude({ account, model, judge, print }: Options): Promise<Agent> {
  let token = fromEnv(TOKEN);
  if (token === undefined) {
    if (account === undefined || !existsSync(account))
      throw new InputError(
        `Claude Code needs --account or CLAUDE_CONFIG_DIR, a folder with a login, or ${TOKEN}`,
      );
    // Whoever only prints the command needs no key.
    token = print ? "" : await keyOf(account);
  }
  return {
    program: "claude",
    secret: token,
    prepare: ({ home }) => {
      const config = join(home, ".claude");
      mkdirSync(config);
      return {
        CLAUDE_CONFIG_DIR: config,
        // Without it Claude Code writes to a fixed place in /tmp, which macOS does not permit.
        CLAUDE_CODE_TMPDIR: join(home, "tmp"),
        [TOKEN]: token,
      };
    },
    command: [
      "claude",
      "-p",
      "--model",
      model.model,
      "--effort",
      model.effort,
      "--setting-sources",
      "project",
      "--strict-mcp-config",
      "--permission-mode",
      "bypassPermissions",
      "--no-session-persistence",
      "--output-format",
      "stream-json",
      "--verbose",
      ...(judge ? ["--disable-slash-commands"] : []),
    ],
  };
}

/** The home of the harness holds no key: that one stays in the environment. */
function harness({ model }: Options): Agent {
  const gateway = fromEnv(GATEWAY);
  const name =
    gateway === undefined ? (KEYS.get(model.model.split("/")[0] ?? "") ?? "") : GATEWAY_KEY;
  const key = fromEnv(name);
  if (key === undefined) throw new InputError(`${name} is not set`);
  return {
    program: "dsh",
    secret: key,
    translate: (lines, code) => translated(lines, model.model, code),
    prepare: ({ home }) => {
      const profile = join(home, ".dsh/profiles/headless");
      mkdirSync(profile, { recursive: true });
      const bundles = ["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-headless"];
      const manifest = {
        name: "dsh-profile-headless",
        private: true,
        dsh: { profile: { bundles } },
      };
      writeFileSync(join(profile, "package.json"), JSON.stringify(manifest));
      writeFileSync(join(profile, "cordis.yml"), "[]\n");
      writeFileSync(join(profile, "cordis.patch.yml"), harnessPatch(model, gateway));
      return { [name]: key };
    },
    command: [
      "dsh",
      "--profile",
      "headless",
      "--json",
      "--permission-mode",
      "danger-full-access",
      "-",
    ],
  };
}

/** The certificates of macOS as a file. Codex takes them from the Keychain, which is closed inside. */
const CERTIFICATES = "/etc/ssl/cert.pem";

function codex({ model, judge, print }: Options): Agent {
  const found = Bun.which("codex");
  if (found === null) throw new InputError("codex is not installed");
  // The installer of Codex makes a folder with bin/codex and the programs that this one starts. It looks
  // for them beside the path by which it was started, so a link to it is not enough.
  const file = realpathSync(found);
  const whole = resolve(file, "../..");
  const links = existsSync(join(whole, "codex-package.json")) ? { "codex-package": whole } : {};
  // Whoever only prints the command needs no key.
  const { key, auth } = print ? { key: "", auth: "" } : codexLogin();
  return {
    program: "codex",
    links,
    secret: key,
    translate: (lines, code) => codexTranslated(lines, model, code),
    prepare: ({ home }) => {
      const folder = join(home, ".codex");
      mkdirSync(folder);
      writeFileSync(join(folder, "auth.json"), auth, { mode: 0o600 });
      return process.platform === "darwin"
        ? {
            CODEX_CA_CERTIFICATE: CERTIFICATES,
            // Codex works with zsh there, which writes each here-document to /tmp without it.
            TMPPREFIX: join(home, "tmp/zsh"),
          }
        : {};
    },
    command: [
      file,
      "exec",
      "--json",
      "--ignore-user-config",
      "--skip-git-repo-check",
      "-m",
      model.model,
      "-c",
      `model_reasoning_effort=${model.effort}`,
      "-c",
      "agents.enabled=false",
      "--disable",
      "apps",
      "--disable",
      "plugins",
      ...(judge ? ["-c", "skills.include_instructions=false"] : []),
      "--dangerously-bypass-approvals-and-sandbox",
      "-",
    ],
  };
}

function agentOf(options: Options): Agent | Promise<Agent> {
  switch (options.model.agent) {
    case "claude":
      return claude(options);
    case "dsh":
      return harness(options);
    case "codex":
      return codex(options);
    default:
      throw new InputError(`there is no agent ${options.model.agent}`);
  }
}

/** The harness and Codex read skills from .agents/skills. It runs inside, where the work is at one place on both systems. */
const MOVE_SKILLS = `[ ! -d .claude/skills ] || {
  mkdir -p .agents && [ ! -e .agents/skills ] && mv .claude/skills .agents/skills && echo .agents/ >> .git/info/exclude
}`;

/** Gives the whole lines of a stream on at once. A key is never cut in two by that: it is in one line. */
function byLine(pass: (said: string) => unknown) {
  const decoder = new TextDecoder();
  let rest = "";
  return {
    take: (part: Uint8Array) => {
      rest += decoder.decode(part, { stream: true });
      const end = rest.lastIndexOf("\n") + 1;
      const whole = rest.slice(0, end);
      rest = rest.slice(end);
      return whole === "" ? undefined : pass(whole);
    },
    end: () => (rest === "" ? undefined : pass(rest)),
  };
}

const without = (secret: string, said: string): string =>
  secret === "" ? said : said.replaceAll(secret, "[key]");
const say = (all: readonly Json[]) =>
  console.log(all.map((event) => JSON.stringify(event)).join("\n"));

/** An agent without them would do a poor job and nobody would see why. */
async function tryPrograms(box: Box): Promise<void> {
  const { code, err, out } = await box.run(["sh", "-c", "bun --version && node --version"]);
  if (code !== 0) throw new InputError(`Bun or Node.js do not start inside: ${err || out}`);
}

async function start(options: Options): Promise<number> {
  const { work, judge, tools } = options;
  const seen = [realpathSync(resolve(import.meta.dir, "..")), work].find((path) => !isHidden(path));
  if (seen !== undefined)
    throw new InputError(
      `${seen} is not in a place that the sandbox hides, others would see it: ${systemOf().hides().join(", ")}`,
    );
  const agent = await agentOf(options);
  const { translate, secret } = agent;
  // Before the sandbox is made: on macOS the work is not at its place while it is open.
  const installer = judge ? undefined : installOf(work);
  const links = { ...agent.links, ...(tools === undefined ? {} : { tools }) };
  const plan = { work, cache: options.cache, links, program: agent.program };
  if (installer !== undefined && !options.print)
    await inSandbox(plan, async (box) => {
      await tryPrograms(box);
      const install = await box.run(installer);
      // The agent meets a project that does not install, and has to deal with it.
      if (install.code !== 0) console.error(install.err);
    });
  return inSandbox(plan, async (box) => {
    if (options.print) {
      console.log(JSON.stringify(box.command(agent.command), null, 2));
      return 0;
    }
    // To its end, before the agent starts: Claude Code gives up when nothing comes for 3 seconds, and
    // whoever asks can be slow. The blob of a stream would only pass our input on.
    const prompt = await Bun.stdin.text();
    const env = agent.prepare(box);
    await tryPrograms(box);
    // Not before it is sure that the agent can start: an input error leaves the work as it was.
    if (translate !== undefined) {
      const moved = await box.run(["sh", "-c", MOVE_SKILLS]);
      if (moved.code !== 0) throw new Error(`the skills could not be moved: ${moved.err}`);
    }
    let lines = "";
    // At once, so that the events are there after a time limit.
    const passed = (to: 1 | 2) => byLine((said) => Bun.write(Bun.file(to), without(secret, said)));
    const from = {
      1: translate === undefined ? passed(1) : byLine((said) => (lines += without(secret, said))),
      2: passed(2),
    };
    // The time limit is a signal, and the sandbox ends this program after it. What came is translated then.
    const cut = (code: number) => {
      if (translate !== undefined) say(translate(events(lines), code));
    };
    process.on("exit", cut);
    const { code } = await box.run(agent.command, {
      env,
      input: new Blob([prompt]),
      onOutput: (part, stream) => from[stream].take(part),
    });
    await from[1].end();
    await from[2].end();
    // Not earlier: a signal can end this program while the rest is written.
    process.off("exit", cut);
    if (translate === undefined) return code === 0 ? 0 : 1;
    const all = translate(events(lines), code);
    say(all);
    return all.some((event) => event["type"] === "result" && event["is_error"] === false) ? 0 : 1;
  });
}

function parse(argv: readonly string[]): Options {
  const values = new Map<string, string>();
  const flags = new Set<string>();
  const places: string[] = [];
  const rest = [...argv];
  for (let part = rest.shift(); part !== undefined; part = rest.shift()) {
    if (part === "--judge" || part === "--print") flags.add(part);
    else if (part === "--account" || part === "--cache" || part === "--tools") {
      const value = rest.shift();
      if (value === undefined) throw new InputError(`${part} has no value\n${USAGE}`);
      values.set(part, resolve(value));
    } else if (part.startsWith("-")) throw new InputError(`unknown argument: ${part}\n${USAGE}`);
    else places.push(part);
  }
  const [key, work] = places;
  if (key === undefined || work === undefined || places.length > 2) throw new InputError(USAGE);
  const model = models().find((one) => one.key === key);
  if (model === undefined) {
    const known = models().map((one) => one.key);
    throw new InputError(`unknown model ${key}, known are ${known.join(", ")}`);
  }
  const tools = values.get("--tools");
  const judge = flags.has("--judge");
  // The judge of the blind preference reads everything in the prompt, its folder is empty.
  if (!existsSync(work) || (!judge && readdirSync(work).length === 0))
    throw new InputError(`there is no work in ${work}`);
  if (judge && (tools === undefined || !existsSync(join(tools, "node_modules"))))
    throw new InputError("a judge needs --tools <folder> with the packages in node_modules");
  const config = fromEnv("CLAUDE_CONFIG_DIR");
  return {
    model,
    work: realpathSync(work),
    account: values.get("--account") ?? (config === undefined ? undefined : resolve(config)),
    cache: values.get("--cache"),
    judge,
    tools,
    print: flags.has("--print"),
  };
}

if (import.meta.main) {
  try {
    const argv = process.argv.slice(2);
    if (argv.includes("--help")) console.log(USAGE);
    else process.exitCode = await start(parse(argv));
  } catch (error) {
    if (!(error instanceof InputError || error instanceof NotBack)) throw error;
    console.error(`${basename(import.meta.path)}: ${error.message}`);
    process.exitCode = error instanceof InputError ? 2 : 1;
  }
}
