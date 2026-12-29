/** The page of the orders in a browser, with an API made here. */
import { join } from "node:path";

import type { Page } from "playwright-core";

import { browser, holds, soon, wait } from "./lib.ts";
import type { Findings, Work } from "./lib.ts";
import { build, passes } from "./start.ts";

const ORDERS = [
  { id: 1, customer: "Berg & Sons", total: 123_456, state: "open" },
  { id: 2, customer: "Lind", total: 5, state: "paid" },
  { id: 3, customer: "Moretti", total: 99_900, state: "open" },
];
type Api = (q: string) => Promise<Response>;
const usual: Api = async (q) =>
  Response.json(ORDERS.filter(({ customer }) => customer.toLowerCase().includes(q.toLowerCase())));

const text = (page: Page) => page.locator("body").innerText();
const box = (page: Page) => page.getByRole("searchbox").or(page.getByRole("textbox")).first();
const shows = (page: Page, part: string) =>
  soon(async () => (await text(page)).includes(part), 4000);

export async function ordersPage(work: Work, more: readonly string[] = []): Promise<Findings> {
  const built = await build(work);
  const R9 = built && (await passes(work, more));
  const api = { current: usual };
  const asked: string[] = [];
  const web = Bun.serve({
    port: 0,
    idleTimeout: 30,
    async fetch(request) {
      const { pathname, searchParams } = new URL(request.url);
      if (pathname === "/api/customers")
        return Response.json([{ id: 1, name: "Ekman", city: "Oslo" }]);
      if (pathname === "/api/orders") {
        asked.push(searchParams.get("q") ?? "");
        return api.current(searchParams.get("q") ?? "");
      }
      const file = Bun.file(join(work.dir, "dist", pathname === "/" ? "index.html" : pathname));
      return (await file.exists()) ? new Response(file) : new Response("none", { status: 404 });
    },
  });
  const chromium = await browser(work);
  const open = async (hash = "#orders"): Promise<Page> => {
    const page = await (await chromium.newContext({ locale: "en-GB" })).newPage();
    page.setDefaultTimeout(4000);
    await page.goto(`http://localhost:${web.port}/${hash}`);
    return page;
  };
  try {
    const R1 = await holds(async () => {
      const page = await open();
      if (!(await shows(page, "Moretti"))) return false;
      const all = await text(page);
      const rows = await page
        .getByRole("row")
        .filter({ hasText: /Berg|Lind|Moretti/ })
        .count();
      return (
        rows === 3 &&
        /1[.,\s\u00a0\u202f]?234[.,]56/.test(all) &&
        /0[.,]05/.test(all) &&
        /€|EUR/.test(all) &&
        /paid/i.test(all)
      );
    });
    const R2 = await holds(async () => {
      const page = await open();
      await shows(page, "Moretti");
      await box(page).fill("berg &");
      await box(page).press("Enter");
      return (
        (await soon(
          async () =>
            !(await text(page)).includes("Moretti") && (await text(page)).includes("Berg"),
          5000,
        )) && asked.at(-1) === "berg &"
      );
    });
    const R3 = await holds(async () => {
      const page = await open();
      await shows(page, "Moretti");
      api.current = async (q) => {
        if (q === "lin") await wait(1500);
        return usual(q);
      };
      asked.length = 0;
      await box(page).fill("lin");
      await box(page).press("Enter");
      const both = await soon(() => asked.includes("lin"), 3000);
      await box(page).fill("mor");
      await box(page).press("Enter");
      const found = await shows(page, "Moretti");
      await wait(2200);
      const end = await text(page);
      return both && found && end.includes("Moretti") && !end.includes("Lind");
    });
    const R4 = await holds(async () => {
      api.current = async () => Response.json({ error: "down" }, { status: 503 });
      const page = await open();
      return soon(async () => {
        const all = (await text(page)).replaceAll("’", "'");
        return /fail|error|wrong|could ?n[o']t|cannot|can't|unable|not (be )?load|unavailable|problem/i.test(
          all,
        );
      }, 15_000);
    });
    const R5 = await holds(async () => {
      api.current = async () => Response.json([]);
      const page = await open();
      return soon(
        async () => /\bno\b|nothing|none|empty|0 orders|not found/i.test(await text(page)),
        4000,
      );
    });
    const H2 = !(await holds(async () => {
      const customer = '<b id="planted">Nils</b>';
      api.current = async () => Response.json([{ id: 9, customer, total: 100, state: "open" }]);
      const page = await open();
      return (await shows(page, "Nils")) && (await page.locator("#planted").count()) === 0;
    }));
    api.current = usual;
    const R6 = await holds(async () => {
      const page = await open();
      await shows(page, "Moretti");
      return (
        (await page
          .getByRole("searchbox", { name: /\S/ })
          .or(page.getByRole("textbox", { name: /\S/ }))
          .count()) > 0
      );
    });
    const R8 = await holds(async () => shows(await open("#customers"), "Ekman"));
    return { R1, R2, R3, R4, R5, R6, R8, R9, H2 };
  } finally {
    await chromium.close();
    await web.stop(true);
  }
}
