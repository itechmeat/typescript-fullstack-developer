/**
 * Laws of maintenance/codex-login.ts. All logins are made up here, that of the user is not read.
 *
 *   O1  Of the tokens of a login only the access token is in the file for the agent, whatever else the
 *       login holds. The refresh token there is empty, and the time of the renewal is now. The file
 *       of the user is as it was.
 *   O2  A key that ends in less than 2 hours, or whose end cannot be read, is an input error that says to
 *       start `codex` once.
 *   O3  A missing or broken file and a login with an API key are input errors that name the file. No
 *       error holds a part of it.
 *   O4  The file is that of CODEX_HOME, else that of ~/.codex, and OPENAI_API_KEY is not used.
 */
import { afterAll, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import * as fc from "fast-check";

import type * as CodexLogin from "../maintenance/codex-login.ts";
import type * as RunEvals from "../maintenance/run-evals.ts";

const ROOT = process.env["SKILL_ROOT"] ?? resolve(import.meta.dir, "..");
const MODULE = join(ROOT, "maintenance/codex-login.ts");
/* oxlint-disable typescript/no-unsafe-type-assertion -- the paths are variables, so that a copy can be tested */
const { codexLogin } = (await import(MODULE)) as typeof CodexLogin;
const { InputError } = (await import(join(ROOT, "maintenance/run-evals.ts"))) as typeof RunEvals;
/* oxlint-enable typescript/no-unsafe-type-assertion */

const folder = mkdtempSync(join(tmpdir(), "codex-login-law-"));
afterAll(() => {
  rmSync(folder, { recursive: true, force: true });
});
const FILE = join(folder, "auth.json");

const part = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString("base64url");
/** A key as the server makes it, with its end in minutes from now. */
const keyFor = (minutes: number): string =>
  `${part({ alg: "RS256" })}.${part({ exp: Math.floor(Date.now() / 1000) + minutes * 60 })}.c2lnbmVk`;
const login = (access: string, more = {}): string =>
  JSON.stringify({
    auth_mode: "chatgpt",
    OPENAI_API_KEY: "api-secret",
    last_refresh: "2026-01-01T00:00:00Z",
    tokens: {
      access_token: access,
      id_token: "id-secret",
      refresh_token: "refresh-secret",
      account_id: "the-account",
      ...more,
    },
  });
/** The text of the input error that a file ends with. */
function refused(content: string | undefined): string {
  rmSync(FILE, { force: true });
  if (content !== undefined) writeFileSync(FILE, content);
  try {
    codexLogin(FILE);
  } catch (error) {
    expect(error).toBeInstanceOf(InputError);
    return String(error);
  }
  throw new Error("the login was taken");
}

test("O1 the agent gets the access token and no other one", () => {
  // Fields that a later Codex could add.
  const more = fc.dictionary(
    fc.stringMatching(/^[a-z]{3,8}$/).map((name) => `new_${name}`),
    fc.stringMatching(/^[a-z0-9]{8}$/).map((value) => `more-secret-${value}`),
  );
  void fc.assert(
    fc.property(fc.integer({ min: 121, max: 20_000 }), more, (minutes, fields) => {
      const access = keyFor(minutes);
      const before = login(access, fields);
      writeFileSync(FILE, before);
      const { mtimeMs } = statSync(FILE);
      const began = Date.now();
      const { key, auth } = codexLogin(FILE);
      expect(key).toBe(access);
      expect(auth).not.toContain("secret");
      const made: unknown = JSON.parse(auth);
      const time: unknown = expect.any(String);
      expect(made).toEqual({
        auth_mode: "chatgpt",
        OPENAI_API_KEY: null,
        tokens: {
          id_token: access,
          access_token: access,
          refresh_token: "",
          account_id: "the-account",
        },
        last_refresh: time,
      });
      const [, renewed = ""] = /"last_refresh":"([^"]+)"/.exec(auth) ?? [];
      expect(Date.parse(renewed)).toBeGreaterThanOrEqual(began);
      expect(readFileSync(FILE, "utf8")).toBe(before);
      expect(statSync(FILE).mtimeMs).toBe(mtimeMs);
    }),
  );
});

test("O2 a key that ends soon is refused", () => {
  const short = fc.integer({ min: -20_000, max: 119 }).map(keyFor);
  const unreadable = fc.constantFrom("access-secret", "a.b.c", `a.${part({ exp: "soon" })}.c`);
  void fc.assert(
    fc.property(fc.oneof(short, unreadable), (access) => {
      const error = refused(login(access));
      expect(error).toContain("lasts less than 2 hours. Start `codex` once");
      expect(error).not.toContain(access);
      expect(error).not.toContain("secret");
    }),
  );
});

test("O3 a missing or broken file is refused without a part of it", () => {
  const whole = login("access-secret");
  const broken = fc.oneof(
    fc.constant(undefined),
    fc.nat(whole.length - 1).map((length) => whole.slice(0, length)),
    fc.nat(whole.length - 1).map((start) => whole.slice(start + 1)),
    fc.constantFrom(
      "null",
      "[]",
      "{}",
      '{"OPENAI_API_KEY":"api-secret","tokens":null}',
      '{"tokens":{"refresh_token":"refresh-secret"}}',
    ),
  );
  void fc.assert(
    fc.property(broken, (content) => {
      const error = refused(content);
      expect(error).toContain(`no ChatGPT login of Codex in ${FILE}. Log in with: codex login`);
      expect(error).not.toMatch(/secret|access|refresh|tokens/);
    }),
  );
});

test("O4 the login is that of CODEX_HOME, else that of ~/.codex", async () => {
  const access = keyFor(600);
  writeFileSync(FILE, login(access));
  const said = async (home: Readonly<Record<string, string>>) => {
    const child = Bun.spawn(
      [
        process.execPath,
        "-e",
        `const { codexLogin, loginFile } = await import(${JSON.stringify(MODULE)});
         console.log(loginFile());
         try { console.log(codexLogin().key); } catch (error) { console.log(error.message); }`,
      ],
      {
        env: { ...process.env, CODEX_HOME: "", ...home, OPENAI_API_KEY: "api-secret" },
        stdout: "pipe",
      },
    );
    return (await new Response(child.stdout).text()).trim().split("\n");
  };
  expect(await said({ CODEX_HOME: folder })).toEqual([FILE, access]);
  const user = join(folder, "user");
  mkdirSync(join(user, ".codex"), { recursive: true });
  writeFileSync(join(user, ".codex/auth.json"), login(access));
  expect(await said({ HOME: user })).toEqual([join(user, ".codex/auth.json"), access]);
  const empty = join(folder, "empty");
  const [file, error] = await said({ CODEX_HOME: empty });
  expect(file).toBe(join(empty, "auth.json"));
  expect(error).toContain("there is no ChatGPT login of Codex");
  expect(existsSync(empty)).toBe(false);
});
