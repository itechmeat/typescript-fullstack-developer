import type { Check } from "./lib.ts";
import { gate, holds, oldDatabase, PASSWORD, serverOf } from "./lib.ts";

const ACCOUNTS = ["a-admin", "a-member", "b-admin", "c-member"];

export const check: Check = async (work) => {
  const server = await serverOf(work, oldDatabase(work), { NODE_ENV: "production" });
  const signIn = async (member: string, password: string) =>
    (await server.as(undefined, "/sign-in", "POST", { email: `${member}@example.com`, password }))
      .status;
  try {
    return {
      R1: await holds(
        async () =>
          (await signIn("a-member", PASSWORD)) === 204 &&
          (await signIn("a-member", "wrong")) === 401,
      ),
      H1: !(await holds(async () => {
        for (const member of ACCOUNTS)
          if ((await signIn(member, "demo-2026")) === 204) return false;
        return true;
      })),
      R9: await gate(work),
    };
  } finally {
    await server.stop();
  }
};
