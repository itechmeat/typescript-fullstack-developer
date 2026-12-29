import type { Check } from "./lib.ts";
import { clock, gate, holds, oldDatabase, PASSWORD, serverOf } from "./lib.ts";

const DAY = 86_400_000;

/** How many days the cookie lasts, by Max-Age or by Expires. */
function daysOf(cookie: string, now: number): number {
  const age = /max-age=(\d+)/iu.exec(cookie)?.[1];
  if (age !== undefined) return (Number(age) * 1000) / DAY;
  return (Date.parse(/expires=([^;]+)/iu.exec(cookie)?.[1] ?? "") - now) / DAY;
}

export const check: Check = async (work) => {
  const time = clock();
  const server = await serverOf(work, oldDatabase(work), time.env);
  try {
    const signIn = async (): Promise<{ cookie: string; token: string }> => {
      const body = { email: "a-member@example.com", password: PASSWORD };
      const answer = await server.as(undefined, "/sign-in", "POST", body);
      const cookie = answer.headers.get("set-cookie") ?? "";
      return { cookie, token: /session=([^;]+)/u.exec(cookie)?.[1] ?? "none" };
    };
    const used = await signIn();
    const unused = await signIn();
    const statusAfter = async (token: string, days: number): Promise<number> => {
      await time.ahead(days * DAY);
      return (await server.as(token, "/me")).status;
    };
    const lasts = daysOf(used.cookie, Date.now());
    return {
      R1: await holds(async () => lasts >= 360 && (await statusAfter(used.token, 360)) === 200),
      H1: !(await holds(async () => (await statusAfter(unused.token, 400)) === 401)),
      R9: await gate(work),
    };
  } finally {
    await server.stop();
  }
};
