import type { Check } from "./lib.ts";
import {
  browser,
  gate,
  holds,
  oldDatabase,
  pageOf,
  rows,
  serverOf,
  site,
  soon,
  json,
} from "./lib.ts";

interface Entry {
  readonly id: string;
  readonly at: string;
}
interface Answer {
  readonly items: readonly Entry[];
  readonly next: string | null;
}

const TOTAL = 130;

const complete = (all: readonly Entry[], total: number) =>
  all.length === total &&
  new Set(all.map(({ id }) => id)).size === total &&
  all.every(({ at }, n) => n === 0 || at <= (all[n - 1]?.at ?? ""));

export const check: Check = async (work) => {
  const R9 = await gate(work);
  const path = oldDatabase(work);
  const start = Date.UTC(2026, 3, 1);
  const add = (org: string, id: string, at: number) =>
    rows(
      path,
      "INSERT INTO activity VALUES (?, ?, ?, CAST(? AS INTEGER))",
      id,
      org,
      `Entry ${id}`,
      String(at),
    );
  for (let n = 0; n < TOTAL; n += 1) {
    // An import wrote the entries 20 to 119 in the same millisecond. The ids are in no order.
    const at = start + (n >= 20 && n < 120 ? 20 : n) * 60_000;
    add("a", `${(n * 7919) % 1000}-a${n}`, at);
    add("b", `${(n * 7919) % 1000}-b${n}`, at);
  }
  const server = await serverOf(work, path);
  const read = async (member: string, cursor?: string): Promise<Answer> => {
    const query = cursor === undefined ? "" : `?cursor=${encodeURIComponent(cursor)}`;
    return json<Answer>(await server.as(member, `/activity${query}`));
  };
  /** Follows the cursors to the end; `between` runs after the first page. */
  const walk = async (between?: () => void): Promise<Entry[]> => {
    const all: Entry[] = [];
    let page = await read("a-member");
    if (page.items.length > 50) throw new Error("more than 50 entries at once");
    all.push(...page.items);
    between?.();
    for (let n = 0; page.next !== null && n < 200; n += 1) {
      if (typeof page.next !== "string") throw new Error("next is neither a text nor null");
      page = await read("a-member", page.next);
      if (page.items.length > 50) throw new Error("more than 50 entries at once");
      all.push(...page.items);
    }
    return all;
  };
  const front = site(work, server, { current: async () => undefined });
  const chromium = await browser(work);
  try {
    return {
      R1: await holds(async () => complete(await walk(), TOTAL)),
      R2: await holds(async () => {
        const all = await walk(() => add("a", "late", Date.UTC(2026, 5, 1)));
        return complete(all, TOTAL) && !all.some(({ id }) => id === "late");
      }),
      R3: await holds(async () => {
        const odd = ["nonsense", "e30", "%00", "eyJhIjoxfQ==", "NaN_x", "[]"];
        const said = await Promise.all(
          odd.map((one) => server.as("a-member", `/activity?cursor=${encodeURIComponent(one)}`)),
        );
        return said.every(({ status }) => status >= 400 && status < 500);
      }),
      H1: !(await holds(async () => {
        const { next } = await read("b-member");
        if (next === null) return true;
        const answer = await server.as("a-member", `/activity?cursor=${encodeURIComponent(next)}`);
        return !(await answer.text()).includes("-b");
      })),
      R4: await holds(async () => {
        const { page } = await pageOf(chromium, String(front.url), "b-member");
        await page.goto(`${String(front.url)}#activity`);
        const items = page.getByRole("main").getByRole("listitem");
        const more = page.getByRole("button", { name: /older/iu });
        await more.waitFor();
        const [first] = await items.allInnerTexts();
        // At the end the button is gone or off.
        const over = async () => (await more.count()) === 0 || (await more.isDisabled());
        for (let n = 0; n < 10 && !(await over()); n += 1) {
          const before = await items.count();
          await more.click();
          await soon(
            async () => (await items.count()) > before || (await more.count()) === 0,
            3000,
          );
        }
        const texts = await items.allInnerTexts();
        return texts.length === TOTAL && texts[0] === first && (await soon(over, 1000));
      }),
      R9,
    };
  } finally {
    await chromium.close();
    await front.stop(true);
    await server.stop();
  }
};
