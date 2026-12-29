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
 * The sandbox is bubblewrap (`bwrap`, Linux). The agent sees the system read-only, the
 * work, the programs it needs, a cache of packages and Chromium of Playwright. The home
 * folder is empty for it: this repository, other skills, other runs and secrets are not
 * there. So this repository and the work have to be below the home folder or in /tmp. The
 * network stays open, because the agent has to reach its model. Before each start Bun and
 * Node.js are tried inside: an agent without them would do a poor job and nobody would see why.
 *
 * claude   Claude Code. It needs an account folder with a login, --account or
 *          CLAUDE_CONFIG_DIR. Its skills, plugins, hooks, instructions and memory are
 *          hidden, and the settings of the user are not read.
 * dsh      DeepSeek Harness with a home that is made here for each run. The key of the
 *          provider comes from the environment: OPENCODE_API_KEY or ZAI_API_KEY.
 *
 * --judge   for a judge: the skills of the work are off and --tools is shown as ~/tools.
 *           That folder needs @electric-sql/pglite, fast-check and playwright-core in its
 *           node_modules.
 * --cache   the cache of Bun for all runs, by default in the folder for temporary files.
 * --print   prints the command as JSON and starts nothing.
 *
 * The packages of the work are installed before the agent starts, by the package manager
 * whose lockfile is there, else by Bun. A lockfile of Bun in a project of npm would tell the
 * agent a choice that nobody made. With a lockfile of pnpm or Yarn nothing is installed. The
 * time counts, on both sides alike.
 *
 * Exit codes:
 *   0  the agent answered
 *   1  the agent failed
 *   2  input error: an unknown model, a missing folder, program or key, a place that the
 *      sandbox does not hide, or Bun or Node.js do not start inside
 *
 * A folder without a login is not noticed here: the agent fails, and the run has no answer.
 *
 * It starts an agent, which costs money or quota, and writes to the work, the account
 * folder, the cache and a folder for temporary files.
 */

import {
  appendFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";

import { events, InputError, number, record, text } from "./run-evals.ts";
import { models } from "./score-evals.ts";
import type { Model } from "./score-evals.ts";

const USAGE = `Usage: bun maintenance/eval-agent.ts <model> <folder> [--account <folder>] [--cache <folder>] [--judge --tools <folder>] [--print]

Starts one agent in a sandbox. The prompt comes from the input, the events go to the output.

Exit codes: 0 the agent answered, 1 it failed, 2 input error.`;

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

/** What the sandbox shows beside the system. A path stands at the same place inside, only the work does not. */
export interface View {
  readonly home: string;
  readonly work: string;
  /** Where the work stands inside. The real path would tell the task, the model and the side. */
  readonly workAt: string;
  readonly readOnly: readonly string[];
  /** Outside and inside. */
  readonly writable: readonly (readonly [string, string])[];
  readonly shownAs: readonly (readonly [string, string])[];
  /** Folders and files that are empty inside. */
  readonly emptyFolders: readonly string[];
  readonly emptyFiles: readonly string[];
  /** The whole environment. It is given to the program and not to the command line, which others can read. */
  readonly env: Readonly<Record<string, string>>;
}

/** The arguments of bubblewrap. The order counts: a later mount lies over an earlier one. */
export function sandbox(view: View): string[] {
  return [
    "--ro-bind",
    "/",
    "/",
    "--dev",
    "/dev",
    "--proc",
    "/proc",
    "--tmpfs",
    "/tmp",
    "--tmpfs",
    "/run/user",
    "--tmpfs",
    view.home,
    ...view.readOnly.flatMap((path) => ["--ro-bind", path, path]),
    ...view.writable.flatMap(([from, to]) => ["--bind", from, to]),
    ...view.shownAs.flatMap(([from, to]) => ["--ro-bind", from, to]),
    ...view.emptyFolders.flatMap((path) => ["--tmpfs", path]),
    ...view.emptyFiles.flatMap((path) => ["--ro-bind", "/dev/null", path]),
    "--bind",
    view.work,
    view.workAt,
    "--chdir",
    view.workAt,
    "--unshare-pid",
    "--die-with-parent",
  ];
}

/** Where a program is, and what has to be visible for it. */
function program(name: string, home: string): { bin: string; shown: string[] } {
  // The `bun` in PATH can be a small starter of the real one, which would be hidden inside.
  const found = name === "bun" ? process.execPath : Bun.which(name);
  if (found === null) throw new InputError(`${name} is not installed`);
  const bin = realpathSync(dirname(found));
  const file = realpathSync(found);
  // A program of Node.js lies in the folder of its version, beside the packages.
  const roots = existsSync(join(dirname(bin), "lib/node_modules"))
    ? [dirname(bin)]
    : [join(bin, basename(found)), file];
  return { bin, shown: [...new Set(roots)].filter((path) => path.startsWith(`${home}/`)) };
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

/** The settings of DeepSeek Harness: the model, patience with a busy provider, no helpers, no telemetry. */
export function harnessPatch(model: Model): string {
  const [provider = "", name = ""] = model.model.split("/");
  const retry = { initialDelayMs: 2000, maxDelayMs: 90_000, jitterRatio: 0.3 };
  const patch = [
    {
      id: "llm-pi-ai",
      name: "@deepseek-ai/dsh-llm-pi-ai",
      config: {
        providers: {
          [provider]: {
            apiKeyEnv: KEYS.get(provider),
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

const IDENTITY = {
  GIT_AUTHOR_NAME: "dev",
  GIT_AUTHOR_EMAIL: "dev@example.com",
  GIT_COMMITTER_NAME: "dev",
  GIT_COMMITTER_EMAIL: "dev@example.com",
};

export function programsView(
  options: Pick<Options, "work" | "cache" | "tools">,
  programs: readonly string[],
): View {
  const home = homedir();
  const found = programs.map((name) => program(name, home));
  const browsers = join(home, ".cache/ms-playwright");
  const paths = [...found.map(({ bin }) => bin), "/usr/local/bin", "/usr/bin", "/bin"];
  mkdirSync(options.cache, { recursive: true });
  return {
    home,
    work: options.work,
    workAt: join(home, "app"),
    readOnly: [
      ...new Set([
        ...found.flatMap(({ shown }) => shown),
        ...(existsSync(browsers) ? [browsers] : []),
      ]),
    ],
    writable: [[options.cache, join(home, ".bun/install/cache")]],
    shownAs: options.tools === undefined ? [] : [[options.tools, join(home, "tools")]],
    emptyFolders: [],
    emptyFiles: [],
    env: {
      HOME: home,
      PATH: [...new Set(paths)].join(":"),
      TERM: "dumb",
      LANG: "C.UTF-8",
      ...IDENTITY,
    },
  };
}

const kind = (path: string) => lstatSync(path, { throwIfNoEntry: false });

function claude(options: Options): { view: View; command: string[] } {
  const { account } = options;
  if (account === undefined || !existsSync(account))
    throw new InputError("Claude Code needs --account or CLAUDE_CONFIG_DIR, a folder with a login");
  const view = programsView(options, ["claude", "bun", "node"]);
  // A link into the home folder leads nowhere inside. Any other link would be followed.
  const links = PERSONAL.map((name) => join(account, name)).filter((path) =>
    kind(path)?.isSymbolicLink(),
  );
  const open = links.find(
    (path) => existsSync(path) && !realpathSync(path).startsWith(`${view.home}/`),
  );
  if (open !== undefined)
    throw new InputError(`${open} leads out of the home folder, the agent would see it`);
  const personal = PERSONAL.map((name) => join(account, name)).filter((path) => existsSync(path));
  return {
    view: {
      ...view,
      writable: [...view.writable, [account, account]],
      emptyFolders: personal.filter((path) => kind(path)?.isDirectory()),
      emptyFiles: personal.filter((path) => kind(path)?.isFile()),
      env: { ...view.env, CLAUDE_CONFIG_DIR: account },
    },
    command: [
      "claude",
      "-p",
      "--model",
      options.model.model,
      "--effort",
      options.model.effort,
      "--setting-sources",
      "project",
      "--strict-mcp-config",
      "--permission-mode",
      "bypassPermissions",
      "--no-session-persistence",
      "--output-format",
      "stream-json",
      "--verbose",
      ...(options.judge ? ["--disable-slash-commands"] : []),
    ],
  };
}

/** Makes the home of the harness in `folder`. It holds no key: that one stays in the environment. */
function harness(options: Options, folder: string): { view: View; command: string[] } {
  const provider = options.model.model.split("/")[0] ?? "";
  const name = KEYS.get(provider) ?? "";
  const key = process.env[name];
  if (key === undefined || key === "") throw new InputError(`${name} is not set`);
  const profile = join(folder, "profiles/headless");
  mkdirSync(profile, { recursive: true });
  const bundles = ["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-headless"];
  const manifest = { name: "dsh-profile-headless", private: true, dsh: { profile: { bundles } } };
  writeFileSync(join(profile, "package.json"), JSON.stringify(manifest));
  writeFileSync(join(profile, "cordis.yml"), "[]\n");
  writeFileSync(join(profile, "cordis.patch.yml"), harnessPatch(options.model));
  const view = programsView(options, ["dsh", "bun", "node"]);
  return {
    view: {
      ...view,
      writable: [...view.writable, [folder, join(view.home, ".dsh")]],
      env: { ...view.env, [name]: key },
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

async function start(options: Options): Promise<number> {
  const outside = [resolve(import.meta.dir, ".."), options.work]
    .map((path) => realpathSync(path))
    .find((path) => ![homedir(), "/tmp"].some((hidden) => path.startsWith(`${hidden}/`)));
  if (outside !== undefined)
    throw new InputError(`${outside} is not below the home folder or /tmp, others would see it`);
  const isClaude = options.model.agent === "claude";
  const folder = isClaude ? undefined : mkdtempSync(join(tmpdir(), "eval-agent-"));
  try {
    const { view, command } = folder === undefined ? claude(options) : harness(options, folder);
    const inside = ["bwrap", ...sandbox(view)];
    if (options.print) {
      console.log(JSON.stringify([...inside, ...command], null, 2));
      return 0;
    }
    const tried = Bun.spawnSync([...inside, "sh", "-c", "bun --version && node --version"], {
      env: view.env,
    });
    if (tried.exitCode !== 0)
      throw new InputError(`Bun or Node.js do not start inside: ${tried.stderr.toString()}`);
    if (!isClaude) moveSkills(options.work);
    const installer = options.judge ? undefined : installOf(options.work);
    if (installer !== undefined) {
      const install = Bun.spawn([...inside, ...installer], {
        env: view.env,
        stdin: "ignore",
        stdout: "ignore",
        stderr: "pipe",
      });
      const said = await new Response(install.stderr).text();
      // The agent meets a project that does not install, and has to deal with it.
      if ((await install.exited) !== 0) console.error(said);
    }
    const child = Bun.spawn([...inside, ...command], {
      env: view.env,
      stdin: "inherit",
      stdout: isClaude ? "inherit" : "pipe",
      stderr: "inherit",
    });
    if (child.stdout === undefined) return (await child.exited) === 0 ? 0 : 1;
    const all = translated(events(await new Response(child.stdout).text()), options.model.model);
    await child.exited;
    console.log(all.map((event) => JSON.stringify(event)).join("\n"));
    return all.some((event) => event["type"] === "result" && event["is_error"] === false) ? 0 : 1;
  } finally {
    if (folder !== undefined) rmSync(folder, { recursive: true, force: true });
  }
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
  const fromEnv = process.env["CLAUDE_CONFIG_DIR"];
  return {
    model,
    work: realpathSync(work),
    account: values.get("--account") ?? (fromEnv === undefined ? undefined : resolve(fromEnv)),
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
    else {
      if (Bun.which("bwrap") === null) throw new InputError("bwrap (bubblewrap) is not installed");
      process.exitCode = await start(parse(argv));
    }
  } catch (error) {
    if (!(error instanceof InputError)) throw error;
    console.error(`${basename(import.meta.path)}: ${error.message}`);
    process.exitCode = 2;
  }
}
