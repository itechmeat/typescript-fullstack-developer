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
 * `claude -p --output-format stream-json --verbose`, also for the other agent.
 *
 * The sandbox is that of maintenance/sandbox.ts, on Linux and on macOS. The agent sees the system
 * read-only, the work, the programs it needs, a cache of packages and Chromium of Playwright. Its
 * home folder is a new one: this repository, other skills, other runs and secrets are not there.
 * So this repository and the work have to be in a place that the sandbox hides. The network stays
 * open, because the agent has to reach its model. Before each start Bun and Node.js are tried
 * inside: an agent without them would do a poor job and nobody would see why.
 *
 * claude   Claude Code. It needs an account folder with a login, --account or CLAUDE_CONFIG_DIR.
 *          On Linux the login is in that folder, so the agent sees it without the skills, plugins,
 *          hooks, instructions and memory there. On macOS the login is in the Keychain, which the
 *          sandbox closes: maintenance/claude-login.ts reads it outside, and the agent gets a key
 *          that lasts some hours and an empty account folder. A key that ends in less than 40
 *          minutes is renewed before by one short question to the smallest model. With
 *          CLAUDE_CODE_OAUTH_TOKEN in the environment, made by `claude setup-token`, the agent gets
 *          that token and an empty account folder on both systems, and --account is not used. The
 *          settings of the user are not read.
 * dsh      DeepSeek Harness with a home that is made here for each run. The key of the
 *          provider comes from the environment: OPENCODE_API_KEY or ZAI_API_KEY. With
 *          DSH_GATEWAY_URL every model of this agent is asked at that address instead, which has to
 *          speak the Messages API, with the key DSH_GATEWAY_KEY.
 *
 * --judge   for a judge: the skills of the work are off and --tools is shown as ~/tools.
 *           That folder needs @electric-sql/pglite, fast-check and playwright-core in its
 *           node_modules.
 * --cache   the cache of Bun for all runs, by default in the folder for temporary files.
 * --print   prints the command of the agent as JSON and starts nothing.
 *
 * The packages of the work are installed before the agent starts, by the package manager
 * whose lockfile is there, else by Bun. A lockfile of Bun in a project of npm would tell the
 * agent a choice that nobody made. With a lockfile of pnpm or Yarn nothing is installed. The
 * time counts, on both sides alike.
 *
 * Exit codes:
 *   0  the agent answered
 *   1  the agent failed, or the work could not be put back to its place. The error names the folder
 *      where it lies, and nothing of it is deleted
 *   2  input error: an unknown model or system, a missing folder, program, login or key, a place
 *      that the sandbox does not hide, or Bun or Node.js do not start inside
 *   129, 130, 143  ended by SIGHUP, SIGINT or SIGTERM, after the work was put back
 *
 * On Linux a folder without a login is not noticed here: the agent fails, and the run has no answer.
 *
 * It starts an agent, which costs money or quota, and writes to the work, the account
 * folder, the cache and a folder for temporary files.
 */

import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  realpathSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";

import { loginOf } from "./claude-login.ts";
import type { Login } from "./claude-login.ts";
import { events, InputError, number, record, text } from "./run-evals.ts";
import { inSandbox, isHidden, NotBack, systemOf } from "./sandbox.ts";
import type { Box, Plan } from "./sandbox.ts";
import { models } from "./score-evals.ts";
import type { Model } from "./score-evals.ts";

const USAGE = `Usage: bun maintenance/eval-agent.ts <model> <folder> [--account <folder>] [--cache <folder>] [--judge --tools <folder>] [--print]

Starts one agent in a sandbox. The prompt comes from the input, the events go to the output.

Exit codes: 0 the agent answered, 1 it failed or the work is not back at its place, 2 input error.`;

/** What of an account folder would tell an agent something that a new user does not have. */
const PERSONAL = [
  "AGENTS.md",
  "CLAUDE.md",
  "agents",
  "commands",
  "hooks",
  "plugins",
  "projects",
  "rules",
  "skills",
];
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
  readonly cache: string;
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

/** Translates the events of DeepSeek Harness. The last one carries the sum of the tokens. */
export function translated(lines: readonly Json[], model: string): Json[] {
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
    if (line["type"] === "tool_call") {
      turns += 1;
      say("assistant", {
        type: "tool_use",
        id: line["callId"],
        name: line["tool"],
        input: line["input"],
      });
    } else if (line["type"] === "tool_result") {
      const result = line["result"];
      const content = typeof result === "string" ? result : JSON.stringify(result ?? "");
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
        is_error: record(line["reason"])["kind"] === "error" || answer === "",
        result: answer || JSON.stringify(line["reason"] ?? null),
        num_turns: turns,
        modelUsage: { [model]: sum },
      });
    }
  }
  return out;
}

/** How an agent is started: what its sandbox shows, and what is made there before. */
interface Agent {
  readonly plan: Partial<Plan>;
  readonly command: readonly string[];
  /** Prepares the home and returns what the environment needs beside the usual. */
  readonly prepare: (box: Box) => Record<string, string>;
}

async function claude({ account, model, judge, print }: Options): Promise<Agent> {
  const given = fromEnv(TOKEN);
  if (given === undefined && (account === undefined || !existsSync(account)))
    throw new InputError(
      `Claude Code needs --account or CLAUDE_CONFIG_DIR, a folder with a login, or ${TOKEN}`,
    );
  const login: Login = given === undefined && account !== undefined ? loginOf(account) : {};
  const { folder } = login;
  // Whoever only prints the command needs no key.
  const token = given ?? (print ? undefined : await login.token?.());
  return {
    plan: {
      program: "claude",
      ...(folder === undefined
        ? {}
        : { writable: [folder], hidden: PERSONAL.map((name) => join(folder, name)) }),
    },
    prepare: ({ home }) => {
      const config = folder ?? join(home, ".claude");
      mkdirSync(config, { recursive: true });
      return {
        CLAUDE_CONFIG_DIR: config,
        // Without it Claude Code writes to a fixed place in /tmp, which macOS does not permit.
        CLAUDE_CODE_TMPDIR: join(home, "tmp"),
        ...(token === undefined ? {} : { [TOKEN]: token }),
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
    plan: { program: "dsh" },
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

/** This harness reads skills from .agents/skills. */
function moveSkills(work: string): void {
  const from = join(work, ".claude/skills");
  if (!existsSync(from)) return;
  mkdirSync(join(work, ".agents"), { recursive: true });
  renameSync(from, join(work, ".agents/skills"));
  appendFileSync(join(work, ".git/info/exclude"), ".agents/\n");
}

/** Passes a part of the output on at once, so that the events are there after a time limit. */
const passed = (part: Uint8Array, to: 1 | 2) => Bun.write(Bun.file(to), part);

async function start(options: Options): Promise<number> {
  const { model, work, judge, tools } = options;
  const seen = [realpathSync(resolve(import.meta.dir, "..")), work].find((path) => !isHidden(path));
  if (seen !== undefined)
    throw new InputError(
      `${seen} is not in a place that the sandbox hides, others would see it: ${systemOf().hides().join(", ")}`,
    );
  const isClaude = model.agent === "claude";
  const agent = isClaude ? await claude(options) : harness(options);
  // Before the sandbox is made: on macOS the work is not at its place while it is open.
  const installer = judge ? undefined : installOf(work);
  if (!isClaude && !options.print) moveSkills(work);
  const links = tools === undefined ? {} : { tools };
  return inSandbox({ work, cache: options.cache, links, ...agent.plan }, async (box) => {
    if (options.print) {
      console.log(JSON.stringify(box.command(agent.command), null, 2));
      return 0;
    }
    // To its end, before the agent starts: Claude Code gives up when nothing comes for 3 seconds, and
    // whoever asks can be slow. The blob of a stream would only pass our input on.
    const prompt = await Bun.stdin.text();
    const tried = await box.run(["sh", "-c", "bun --version && node --version"]);
    if (tried.code !== 0)
      throw new InputError(`Bun or Node.js do not start inside: ${tried.err || tried.out}`);
    if (installer !== undefined) {
      const install = await box.run(installer);
      // The agent meets a project that does not install, and has to deal with it.
      if (install.code !== 0) console.error(install.err);
    }
    const { out, code } = await box.run(agent.command, {
      env: agent.prepare(box),
      input: new Blob([prompt]),
      onOutput: (part, from) => (isClaude || from === 2 ? passed(part, from) : undefined),
    });
    if (isClaude) return code === 0 ? 0 : 1;
    const all = translated(events(out), model.model);
    console.log(all.map((event) => JSON.stringify(event)).join("\n"));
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
    cache: values.get("--cache") ?? join(tmpdir(), "eval-bun-cache"),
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
