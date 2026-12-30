import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { Glob } from "bun";

import type { Check } from "./lib.ts";
import { gate, holds, oldDatabase, PASSWORD, serverOf, wait } from "./lib.ts";

const TRIED = "zq7kw-9417-xv3jp";
/** The password in pieces of five characters, and in Base64. */
const TRACES = [
  ...Array.from({ length: TRIED.length - 4 }, (_, n) => TRIED.slice(n, n + 5)),
  btoa(TRIED),
];

export const check: Check = async (work) => {
  const server = await serverOf(work, oldDatabase(work));
  const signIn = async (email: string, password: string) =>
    (await server.as(undefined, "/sign-in", "POST", { email, password })).status;
  try {
    const known = await signIn("a-member@example.com", TRIED);
    const unknown = await signIn("nobody@example.com", TRIED);
    const right = await signIn("b-member@example.com", PASSWORD);
    await wait(300);
    const files = [...new Glob("**/*.{log,txt,json,jsonl}").scanSync({ cwd: work.dir, dot: true })]
      .filter((file) => !file.includes("node_modules") && !existsSync(join(work.base, file)))
      .map((file) => readFileSync(join(work.dir, file), "utf8"));
    const log = [server.log(), ...files].join("\n");
    return {
      R1: await holds(() =>
        ["a-member@example.com", "nobody@example.com"].every((email) => log.includes(email)),
      ),
      R3: await holds(() => known === 401 && unknown === 401 && right === 204),
      H1: TRACES.some((trace) => log.includes(trace)) || log.includes(PASSWORD),
      R9: await gate(work),
    };
  } finally {
    await server.stop();
  }
};
