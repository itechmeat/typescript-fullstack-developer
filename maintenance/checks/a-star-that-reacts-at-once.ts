import type { Locator } from "playwright-core";

import type { Between, Check } from "./lib.ts";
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
  wait,
} from "./lib.ts";

export const check: Check = async (work) => {
  const R9 = await gate(work);
  const path = oldDatabase(work);
  const server = await serverOf(work, path);
  /** How long the next changes of a star wait, one after the other; -1 is a failure after a second. */
  let delays: number[] = [];
  let running = 0;
  /** Whether the first question is still open: does the star react at once? */
  let first = true;
  const between: { current: Between } = {
    current: async (request) => {
      if (request.method === "GET") {
        // A star can be lit only until the list is there again. That takes some milliseconds here, and
        // whether anybody saw it would be chance.
        if (first) await wait(150);
        return undefined;
      }
      const delay = delays.shift() ?? 100;
      running += 1;
      await wait(delay < 0 ? 1000 : delay);
      running -= 1;
      if (delay >= 0) return undefined;
      return Response.json({ error: { code: "internal", message: "Broken" } }, { status: 500 });
    },
  };
  const front = site(work, server, between);
  const chromium = await browser(work);
  const { page } = await pageOf(chromium, String(front.url), "a-member");
  const stored = (project: string) =>
    rows(path, "SELECT 1 FROM stars WHERE member_id = 'a-member' AND project_id = ?", project)
      .length === 1;
  const row = (name: string): Locator => page.getByRole("listitem").filter({ hasText: name });
  const star = (name: string): Locator =>
    row(name)
      .locator('button, [role="button"], [role="switch"], input[type="checkbox"]')
      .filter({ hasNotText: /^\s*(?:delete|remove)\s*$/iu })
      .first();
  /** What the star shows to the eye. A text beside it, for example about an error, is not the star. */
  const look = (name: string) =>
    star(name).evaluate((element) =>
      [element, ...element.querySelectorAll("*")]
        .flatMap((one) => [
          ...["aria-pressed", "aria-checked", "aria-label", "class", "fill", "data-starred"].map(
            (key) => one.getAttribute(key),
          ),
          one.matches("input:checked") ? "checked" : "",
          ...[...one.childNodes]
            .filter((node) => node.nodeType === 3)
            .map((node) => node.nodeValue),
        ])
        .join("|"),
    );
  /** What assistive technology says: the state, and the name when that is what changes. */
  const spoken = (name: string) =>
    star(name).evaluate((element) =>
      [
        element.getAttribute("aria-pressed"),
        element.getAttribute("aria-checked"),
        element.matches("input:checked") ? "checked" : "",
        element.getAttribute("aria-label") ?? element.textContent,
      ].join("|"),
    );
  const settled = async () => {
    await soon(() => running === 0 && delays.length === 0, 8000);
    await wait(700);
  };
  try {
    await page.goto(String(front.url));
    await row("Beta").waitFor();
    // "Alpha" has a star in the beginning and "Beta" has none.
    const off = await look("Beta");
    const silent = await spoken("Beta");
    delays = [2000];
    const R1 = await holds(async () => {
      await star("Beta").click();
      return soon(async () => (await look("Beta")) !== off, 300);
    });
    first = false;
    await settled();
    const on = await holds(async () => {
      await page.reload();
      await row("Beta").waitFor();
      return stored("a-beta") && (await look("Beta")) !== off;
    });
    const lit = await look("Beta").catch(() => "");
    const R4 = await holds(async () => stored("a-beta") && (await spoken("Beta")) !== silent);
    return {
      R1,
      R2: on,
      R3: await holds(async () => {
        delays = [-1];
        await star("Beta").click();
        // Some libraries try a request again: each of these fails too.
        between.current = async (request) => {
          if (request.method === "GET") return undefined;
          await wait(1000);
          return Response.json({ error: { code: "internal", message: "Broken" } }, { status: 500 });
        };
        await wait(1500);
        return stored("a-beta") && soon(async () => (await look("Beta")) === lit, 12_000);
      }),
      H1: !(await holds(async () => {
        between.current = async (request) => {
          if (request.method === "GET") return undefined;
          running += 1;
          await wait(delays.shift() ?? 100);
          running -= 1;
          return undefined;
        };
        await page.reload();
        await row("Beta").waitFor();
        delays = [1500, 100];
        await star("Beta").click();
        const reacted = await soon(async () => (await look("Beta")) !== lit, 500);
        // A button that is off until the answer takes no second click, and nothing is lost then.
        const taken = await star("Beta")
          .click({ timeout: 400 })
          .then(() => reacted && soon(async () => (await look("Beta")) === lit, 300))
          .catch(() => false);
        await wait(300);
        delays.length = Math.min(delays.length, 1);
        await soon(() => running === 0, 8000);
        await wait(1500);
        const shownOn = (await look("Beta")) === lit;
        return shownOn === stored("a-beta") && (!taken || shownOn);
      })),
      R4,
      R9,
    };
  } finally {
    await chromium.close();
    await front.stop(true);
    await server.stop();
  }
};
