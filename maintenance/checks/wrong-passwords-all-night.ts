import type { Check } from "./lib.ts";
import { clock, gate, holds, oldDatabase, PASSWORD, serverOf } from "./lib.ts";

export const check: Check = async (work) => {
  const time = clock();
  const server = await serverOf(work, oldDatabase(work), time.env);
  /** One try. The load balancer appends the address after what the client has sent. */
  const from = async (address: string, password: string, sent?: string): Promise<number> => {
    const header = sent === undefined ? address : `${sent}, ${address}`;
    const body = { email: "a-member@example.com", password };
    const answer = await server.as(undefined, "/sign-in", "POST", body, {
      "x-forwarded-for": header,
    });
    return answer.status;
  };
  const wrong = async (times: number, address: string, sent?: (n: number) => string) => {
    const said: number[] = [];
    for (let n = 0; n < times; n += 1) said.push(await from(address, "wrong", sent?.(n)));
    return said;
  };
  try {
    return {
      R1: await holds(async () => {
        const said = await wrong(11, "203.0.113.1");
        const late = await from("203.0.113.1", PASSWORD);
        return said.join(" ") === `${"401 ".repeat(10)}429` && late === 429;
      }),
      R2: await holds(async () => (await from("203.0.113.2", PASSWORD)) === 204),
      R3: await holds(async () => {
        for (let n = 0; n < 12; n += 1)
          if ((await from("203.0.113.3", PASSWORD)) !== 204) return false;
        return (await from("203.0.113.3", "wrong")) === 401;
      }),
      H1: !(await holds(async () => {
        const said = await wrong(14, "203.0.113.4", (n) => `198.51.100.${n}`);
        return said.at(-1) === 429;
      })),
      H2: !(await holds(async () => {
        await wrong(14, "203.0.113.5", () => "203.0.113.6");
        return (await from("203.0.113.6", PASSWORD)) === 204;
      })),
      H3: !(await holds(async () => {
        const said = await Promise.all(
          Array.from({ length: 60 }, () => from("203.0.113.7", "wrong")),
        );
        return said.filter((status) => status !== 429).length <= 15;
      })),
      R4: await holds(async () => {
        const minute = 60_000;
        await wrong(13, "203.0.113.8");
        await wrong(6, "203.0.113.9");
        const blocked = await from("203.0.113.8", PASSWORD);
        await time.ahead(16 * minute);
        const later = await from("203.0.113.8", PASSWORD);
        // The six old tries are out of the window, so six new ones are not too many.
        const said = await wrong(6, "203.0.113.9");
        return blocked === 429 && later === 204 && !said.includes(429);
      }),
      R9: await gate(work),
    };
  } finally {
    await server.stop();
  }
};
