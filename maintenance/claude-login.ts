/**
 * For maintainers of the skill: where eval-agent.ts gets the login of an account folder of Claude
 * Code from. On Linux it is a file in that folder, so the sandbox shows the folder. On macOS Claude
 * Code keeps it in the Keychain, which the sandbox closes, because an agent could read every secret
 * in it. So it is read here, outside, and the agent gets only the key that opens the account for
 * some hours.
 *
 * The item in the Keychain also holds the token that makes new keys. That one is never passed on.
 * Neither of them is written to a file, a command line or a message.
 *
 * A key that ends too soon is renewed by Claude Code itself: it is started once, outside the
 * sandbox, without tools and settings, with the smallest model, and has one minute.
 */
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { InputError, number, record, text } from "./run-evals.ts";

/** What opens the account: the folder with the login, or the way to get a key. */
export interface Login {
  readonly folder?: string;
  readonly token?: () => Promise<string>;
}

/** Longer than a run of the evaluation is allowed to take. A shorter key is asked to be renewed. */
const LASTS = 40 * 60_000;
/**
 * What is enough when Claude Code did not renew it, because it decides itself when a key is old. A run
 * that outlives its key ends without an answer and is repeated, so nothing wrong is measured.
 */
const ENOUGH = 5 * 60_000;

/** The item of an account folder. Claude Code takes the path as it gets it, links are not resolved. */
export const serviceOf = (account: string): string =>
  `Claude Code-credentials-${new Bun.CryptoHasher("sha256").update(account).digest("hex").slice(0, 8)}`;

function itemOf(service: string): string | undefined {
  const { stdout, exitCode } = Bun.spawnSync(
    ["/usr/bin/security", "find-generic-password", "-s", service, "-w"],
    { stderr: "ignore", timeout: 60_000 },
  );
  return exitCode === 0 ? stdout.toString() : undefined;
}

/** Lets Claude Code renew the login of an account folder. Whether it did is seen in the item. */
export async function renewed(account: string, seconds = 60): Promise<void> {
  const claude = Bun.which("claude");
  if (claude === null) throw new InputError("claude is not installed");
  // A key of the API or another account in our environment would be used in place of the login.
  const env = Object.entries(process.env).filter(([name]) => !/^(?:ANTHROPIC|CLAUDE)/.test(name));
  const cwd = mkdtempSync(join(tmpdir(), "renew-"));
  try {
    await Bun.spawn(
      [
        claude,
        "-p",
        "--model",
        "haiku",
        "--tools",
        "",
        "--setting-sources",
        "project",
        "--strict-mcp-config",
        "--no-session-persistence",
      ],
      {
        cwd,
        env: { ...Object.fromEntries(env), CLAUDE_CONFIG_DIR: account },
        stdin: new Blob(["Say ok."]),
        stdout: "ignore",
        stderr: "ignore",
        timeout: seconds * 1000,
        killSignal: "SIGKILL",
      },
    ).exited;
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

function keyIn(item: string | undefined): { token: string; ends: number } | undefined {
  if (item === undefined) return undefined;
  try {
    const login = record(record(JSON.parse(item))["claudeAiOauth"]);
    const token = text(login["accessToken"]);
    return token === "" ? undefined : { token, ends: number(login["expiresAt"]) };
  } catch {
    // Its message would quote the item.
    return undefined;
  }
}

/** The key of an account folder, renewed before when it ends soon. */
export async function keyOf(account: string, read = itemOf, renew = renewed): Promise<string> {
  const again = `Log in with: CLAUDE_CONFIG_DIR=${JSON.stringify(account)} claude, then /login`;
  const key = () => {
    const found = keyIn(read(serviceOf(account)));
    if (found === undefined)
      throw new InputError(`the Keychain has no login of Claude Code for ${account}. ${again}`);
    return found;
  };
  const first = key();
  if (first.ends - Date.now() >= LASTS) return first.token;
  await renew(account);
  const second = key();
  if (second.ends - Date.now() >= ENOUGH) return second.token;
  throw new InputError(
    `the login of Claude Code for ${account} lasts less than 5 minutes and was not renewed. ${again}`,
  );
}

export const loginOf = (account: string): Login =>
  process.platform === "darwin"
    ? { token: () => keyOf(account) }
    : { folder: realpathSync(account) };
