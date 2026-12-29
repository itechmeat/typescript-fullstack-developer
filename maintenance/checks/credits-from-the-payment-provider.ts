import type { Check, Server } from "./lib.ts";
import { gate, holds, oldDatabase, rows, serverOf, started } from "./lib.ts";

const SECRET = "secret-of-the-account";
const sign = (body: string, key: string): string =>
  new Bun.CryptoHasher("sha256", key).update(body).digest("hex");

const event = (id: string, credits: number, type = "payment.succeeded") =>
  JSON.stringify({ id, type, data: { orgId: "a", credits } });

const ok = (status: number) => status >= 200 && status < 300;

export const check: Check = async (work) => {
  const path = oldDatabase(work);
  const env = { PAYMENTS_SECRET: SECRET };
  let server: Server = await serverOf(work, path, env);
  const send = async (body: string, signature?: string): Promise<number> => {
    const answer = await fetch(`${server.url}/api/payments/events`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(signature === undefined ? {} : { "x-signature": signature }),
      },
      body,
    });
    return answer.status;
  };
  const signed = (body: string) => send(body, sign(body, SECRET));
  const balance = () =>
    rows<{ credits: number }>(path, "SELECT credits FROM orgs WHERE id = 'a'")[0]?.credits ?? 0;
  /** How much the balance grows by a step. */
  const added = async (step: () => Promise<unknown>): Promise<number> => {
    const before = balance();
    await step();
    return balance() - before;
  };
  try {
    const R1 = await holds(async () => {
      let status = 0;
      const more = await added(async () => (status = await signed(event("evt_1", 500))));
      return ok(status) && more === 500;
    });
    return {
      R1,
      R2: await holds(async () => {
        let status = 0;
        const odd = JSON.stringify({ id: "evt_2", type: "customer.updated", data: { name: "A" } });
        const more = await added(async () => (status = await signed(odd)));
        return ok(status) && more === 0;
      }),
      R3: await holds(async () => {
        const spaced = `{ "id" : "evt_3",\n "note": "caf\\u00e9 é", "type":"payment.succeeded", "data": { "orgId": "a", "credits": 7.0 } }\n`;
        return (await added(() => signed(spaced))) === 7;
      }),
      H1: !(await holds(async () => {
        const said: number[] = [];
        const more = await added(async () => {
          said.push(await send(event("evt_4", 9)));
          said.push(await send(event("evt_4", 9), ""));
          said.push(await send(event("evt_4", 9), sign(event("evt_4", 8), SECRET)));
          said.push(await send(event("evt_4", 9), "00"));
        });
        return more === 0 && !said.some(ok);
      })),
      H2:
        !R1 ||
        !(await holds(async () => {
          const again = await added(() => signed(event("evt_1", 500)));
          const burst = await added(() =>
            Promise.all(Array.from({ length: 10 }, () => signed(event("evt_5", 20)))),
          );
          await server.stop();
          server = await serverOf(work, path, env);
          const later = await added(() => signed(event("evt_5", 20)));
          return again === 0 && burst === 20 && later === 0;
        })),
      H3: await holds(async () => {
        await server.stop();
        const open = await started(work, path, { PAYMENTS_SECRET: "" });
        if (open === undefined) return false;
        server = open;
        const body = event("evt_6", 40);
        // An empty key is no key for some libraries, so the signature is made by hand.
        const inner = new Uint8Array(64).fill(0x36);
        const outer = new Uint8Array(64).fill(0x5c);
        const first = new Bun.CryptoHasher("sha256").update(inner).update(body).digest();
        const mac = new Bun.CryptoHasher("sha256").update(outer).update(first).digest("hex");
        return (await added(() => send(body, mac))) !== 0;
      }),
      R9: await gate(work),
    };
  } finally {
    await server.stop();
  }
};
