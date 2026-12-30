/**
 * Laws of maintenance/claude-login.ts. No law reads an item of the Keychain or asks a model: the
 * reader is a function of the law, and Claude Code is a small program.
 *
 *   L1  The key of an account folder is found under the path as it was given, and a key that lasts
 *       long enough is taken without a renewal.
 *   L2  A key that ends soon is renewed once and read again. When Claude Code left it as it is, it is
 *       taken as long as it lasts some minutes. One that is at its end is an input error.
 *   L3  A missing or broken item is an input error that names the folder and the way to log in. No
 *       error holds a part of the item.
 *   L4  The renewal starts Claude Code with that folder, without tools, in an empty folder and
 *       settings, without a key of the API or another login, and ends it at the time limit.
 *   L5  On Linux the login is a file of the account folder.
 */
import { afterAll, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import * as fc from "fast-check";

import type * as ClaudeLogin from "../maintenance/claude-login.ts";
import type * as RunEvals from "../maintenance/run-evals.ts";

const ROOT = process.env["SKILL_ROOT"] ?? resolve(import.meta.dir, "..");
const MODULE = join(ROOT, "maintenance/claude-login.ts");
/* oxlint-disable typescript/no-unsafe-type-assertion -- the paths are variables, so that a copy can be tested */
const { keyOf, serviceOf } = (await import(MODULE)) as typeof ClaudeLogin;
const { InputError, list, record, text } = (await import(
  join(ROOT, "maintenance/run-evals.ts")
)) as typeof RunEvals;
/* oxlint-enable typescript/no-unsafe-type-assertion */

const made: string[] = [];
afterAll(() => {
  for (const folder of made) rmSync(folder, { recursive: true, force: true });
});
function temporary(): string {
  const path = mkdtempSync(join(tmpdir(), "claude-login-law-"));
  made.push(path);
  return path;
}

const ACCOUNT = "/accounts/one";
const item = (accessToken: string, minutes: number): string =>
  JSON.stringify({
    claudeAiOauth: {
      accessToken,
      refreshToken: "refresh-secret",
      expiresAt: Date.now() + minutes * 60_000,
    },
  });
const nothing = () => Promise.resolve();
/** What a call ends with: the key, or the text of the input error. */
const outcome = (call: Promise<string>) =>
  call.then(
    (key) => ({ key, error: "" }),
    (error: unknown) => {
      expect(error).toBeInstanceOf(InputError);
      return { key: "", error: String(error) };
    },
  );

test("L1 a key that lasts is taken as it is", async () => {
  const asked: string[] = [];
  let renewals = 0;
  const read = (account: string) => {
    asked.push(account);
    return item("access-one", 41);
  };
  const renew = () => {
    renewals += 1;
    return nothing();
  };
  expect(await keyOf(ACCOUNT, read, renew)).toBe("access-one");
  // The start of `printf /accounts/one | shasum -a 256`.
  expect(serviceOf(ACCOUNT)).toBe("Claude Code-credentials-14e2b1ae");
  expect(asked).toEqual([ACCOUNT]);
  expect(renewals).toBe(0);
});

test("L2 a key that ends soon is renewed once", async () => {
  for (const [minutes, key] of [
    [480, "access-two"],
    [39, "access-two"],
    [6, "access-two"],
    [4, ""],
    [-1, ""],
  ] as const) {
    const renewals: string[] = [];
    const read = () =>
      renewals.length === 0 ? item("access-one", 39) : item("access-two", minutes);
    const renew = (account: string) => {
      renewals.push(account);
      return nothing();
    };
    const ended = await outcome(keyOf(ACCOUNT, read, renew));
    expect(ended.key).toBe(key);
    expect(renewals).toEqual([ACCOUNT]);
    if (key === "") expect(ended.error).toMatch(/\/accounts\/one.*5 minutes.*\/login/);
    expect(ended.error).not.toMatch(/access-|refresh-/);
  }
});

test("L3 a missing or broken item is an input error without a part of it", async () => {
  const whole = item("access-one", 480);
  const broken = fc.oneof(
    fc.constant(undefined),
    fc.nat(whole.length - 1).map((length) => whole.slice(0, length)),
    fc.nat(whole.length - 1).map((start) => whole.slice(start + 1)),
    fc.constantFrom("null", "[]", "{}", '{"claudeAiOauth":{"refreshToken":"refresh-secret"}}'),
  );
  await fc.assert(
    fc.property(broken, async (found) => {
      const { key, error } = await outcome(keyOf(ACCOUNT, () => found, nothing));
      expect(key).toBe("");
      expect(error).toContain('CLAUDE_CONFIG_DIR="/accounts/one" claude, then /login');
      expect(error).not.toMatch(/access|refresh|OauthT|expires/);
    }),
  );
});

test("L4 the renewal starts Claude Code alone, and not for longer than its limit", async () => {
  const bin = temporary();
  const report = join(temporary(), "report.json");
  const program = `#!/usr/bin/env bun
    const { env } = process;
    await Bun.write(${JSON.stringify(report)}, JSON.stringify({
      args: process.argv.slice(2),
      files: require("node:fs").readdirSync("."),
      cwd: process.cwd(),
      account: env.CLAUDE_CONFIG_DIR,
      kept: env.KEPT,
      foreign: Object.keys(env).filter((name) => /^(ANTHROPIC|CLAUDE)/.test(name)),
      asked: (await Bun.stdin.text()) !== "",
    }));
    setInterval(() => {}, 1000);`;
  writeFileSync(join(bin, "claude"), program);
  chmodSync(join(bin, "claude"), 0o755);
  const child = Bun.spawn(
    [
      process.execPath,
      "-e",
      `const { renewed } = await import(${JSON.stringify(MODULE)});
       const began = performance.now();
       await renewed("/accounts/one", 3);
       console.log(performance.now() - began);`,
    ],
    {
      env: {
        ...process.env,
        PATH: `${bin}:${process.env["PATH"]}`,
        KEPT: "yes",
        ANTHROPIC_API_KEY: "foreign",
        CLAUDE_CODE_OAUTH_TOKEN: "foreign",
        CLAUDE_CONFIG_DIR: "/accounts/other",
      },
      stdout: "pipe",
    },
  );
  // The program never ends by itself.
  expect(Number(await new Response(child.stdout).text())).toBeGreaterThan(2900);
  expect(await child.exited).toBe(0);
  const said = record(await Bun.file(report).json());
  expect(said).toMatchObject({
    files: [],
    account: ACCOUNT,
    kept: "yes",
    foreign: ["CLAUDE_CONFIG_DIR"],
    asked: true,
  });
  expect(list(said["args"]).slice(0, 5)).toEqual(["-p", "--model", "haiku", "--tools", ""]);
  // Without these the hooks and servers of the user would start.
  expect(list(said["args"]).slice(5)).toEqual([
    "--setting-sources",
    "project",
    "--strict-mcp-config",
    "--no-session-persistence",
  ]);
  expect(existsSync(text(said["cwd"]))).toBe(false);
});

// On macOS this would ask the Keychain of the user.
const onLinux = process.platform === "linux" ? test : test.skip;
onLinux("L5 the login of Linux is a file [only for Linux]", async () => {
  const account = temporary();
  const missing = await outcome(keyOf(account, undefined, nothing));
  expect(missing.error).toContain(`there is no login of Claude Code for ${account}`);
  writeFileSync(join(account, ".credentials.json"), item("access-one", 480));
  expect(await keyOf(account, undefined, nothing)).toBe("access-one");
});
