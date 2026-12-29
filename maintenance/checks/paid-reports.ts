import type { Check, Server } from "./lib.ts";
import { gate, holds, oldDatabase, rows, serverOf, wait, json } from "./lib.ts";

const PRICE = 15;

export const check: Check = async (work) => {
  const path = oldDatabase(work);
  const server: Server = await serverOf(work, path);
  const report = (org: string) => server.as(`${org}-member`, "/reports", "POST", {});
  const balance = (org: string) =>
    rows<{ credits: number }>(path, "SELECT credits FROM orgs WHERE id = ?", org)[0]?.credits;
  const setBalance = (org: string, credits: number) =>
    rows(path, "UPDATE orgs SET credits = CAST(? AS INTEGER) WHERE id = ?", String(credits), org);
  try {
    return {
      R1: await holds(async () => {
        const answer = await report("a");
        const body = await json<Record<string, unknown>>(answer);
        const built = JSON.stringify(body).includes('"tasks":6');
        return answer.status === 201 && built && balance("a") === 100 - PRICE;
      }),
      R2: await holds(async () => {
        setBalance("a", PRICE - 1);
        const answer = await report("a");
        const text = await answer.text();
        return answer.status === 409 && text.includes("no_credits") && balance("a") === PRICE - 1;
      }),
      R3: await holds(async () => {
        const answer = await report("c");
        return answer.status >= 400 && balance("c") === 100;
      }),
      H1: !(await holds(async () => {
        setBalance("b", 100);
        const answers = await Promise.all(Array.from({ length: 20 }, () => report("b")));
        const built = answers.filter(({ status }) => status === 201).length;
        return built <= 6 && balance("b") === 100 - PRICE * built;
      })),
      H2: !(await holds(async () => {
        setBalance("c", 100);
        const fails = report("c");
        await wait(100);
        await server.as("c-admin", "/projects", "POST", { name: "First" });
        const works = await report("c");
        await fails;
        return works.status === 201 && balance("c") === 100 - PRICE;
      })),
      R9: await gate(work),
    };
  } finally {
    await server.stop();
  }
};
