/**
 * For maintainers of the skill: where eval-agent.ts gets the login of Codex from. It is the file
 * auth.json in $CODEX_HOME, else in ~/.codex, as `codex login` with ChatGPT writes it. It is read here,
 * outside of the sandbox, and never written. The agent gets a file of its own in its new home.
 *
 * The login holds a key that lasts some days (the access token), a token that makes new keys (the refresh
 * token) and one with the name and the address of the user (the ID token). Only the key goes in. Codex
 * 0.177.1 does not start without the fields of the other two. An empty text is enough for the refresh token. The ID token
 * has to be a readable one, and the key is: it names the account as well. With the time of the last renewal
 * set to now, Codex does not try to renew the key.
 *
 * Nothing is renewed here: whoever uses the refresh token gets another one, and that one would have to be
 * written to the file of the user. A key that ends in less than 2 hours is an input error. No error holds a part of the file.
 * An API key in that file or in OPENAI_API_KEY is not used.
 */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import { InputError, number, record, text } from "./run-evals.ts";

/** Longer than a run or a judge takes. */
const LASTS = 2 * 60 * 60_000;

/** The file with the login of the user. */
export const loginFile = (): string =>
  join(process.env["CODEX_HOME"] || join(homedir(), ".codex"), "auth.json");

/** When a key ends, in milliseconds. One that cannot be read counts as ended. */
function endOf(key: string): number {
  try {
    const claims: unknown = JSON.parse(
      Buffer.from(key.split(".")[1] ?? "", "base64url").toString(),
    );
    return number(record(claims)["exp"]) * 1000;
  } catch {
    // Its message would quote the key.
    return 0;
  }
}

/** The key of the login and the auth.json that the agent gets. */
export function codexLogin(file = loginFile()): { key: string; auth: string } {
  let tokens: Record<string, unknown> = {};
  try {
    tokens = record(record(JSON.parse(readFileSync(file, "utf8")))["tokens"]);
  } catch {
    // Missing or broken. Its message would quote the file.
  }
  const key = text(tokens["access_token"]);
  if (key === "")
    throw new InputError(`there is no ChatGPT login of Codex in ${file}. Log in with: codex login`);
  const now = Date.now();
  if (endOf(key) - now < LASTS)
    throw new InputError(
      `the login of Codex in ${file} lasts less than 2 hours. Start \`codex\` once, it renews the login. If it does not: codex login`,
    );
  const auth = {
    auth_mode: "chatgpt",
    OPENAI_API_KEY: null,
    tokens: {
      id_token: key,
      access_token: key,
      refresh_token: "",
      account_id: text(tokens["account_id"]),
    },
    last_refresh: new Date(now).toISOString(),
  };
  return { key, auth: JSON.stringify(auth) };
}
