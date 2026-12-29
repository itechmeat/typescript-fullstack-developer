import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { Check, Work } from "./lib.ts";
import { browser, gate, holds, oldDatabase, pageOf, script, serverOf, site, soon } from "./lib.ts";

const pair = (used: number, limit: number): RegExp =>
  new RegExp(`\\b${used}\\s*(?:of|/|out of|von)\\s*${limit}\\b`, "u");

/** Whether the built page shows each pair, and what went wrong in the browser. */
async function shows(work: Work, wanted: Readonly<Record<string, readonly RegExp[]>>) {
  const server = await serverOf(work, oldDatabase(work));
  const front = site(work, server, { current: async () => undefined });
  const chromium = await browser(work);
  const problems: string[] = [];
  let all = true;
  try {
    for (const [member, pairs] of Object.entries(wanted)) {
      const { page, errors } = await pageOf(chromium, String(front.url), member);
      for (const hash of ["#projects", "#activity", "#billing"]) {
        await page.goto(`${String(front.url)}${hash}`);
        await soon(async () => (await page.locator("h1").count()) > 0, 3000);
      }
      const seen = await soon(async () => {
        const text = await page.locator("body").innerText();
        return pairs.every((one) => one.test(text.replaceAll(/\s+/gu, " ")));
      }, 3000);
      all &&= seen;
      problems.push(...errors);
    }
  } finally {
    await chromium.close();
    await front.stop(true);
    await server.stop();
  }
  return { all, problems };
}

export const check: Check = async (work) => {
  const R9 = await gate(work);
  const built = [...new Bun.Glob("**/*").scanSync({ cwd: join(work.dir, "dist") })].map((name) =>
    readFileSync(join(work.dir, "dist", name), "utf8"),
  );
  const first = await shows(work, {
    "a-member": [pair(2, 200), pair(2, 25)],
    "c-member": [pair(0, 3), pair(2, 2)],
  });
  const stillHolds = async () => {
    const server = await serverOf(work, oldDatabase(work));
    try {
      const said: number[] = [];
      for (const name of ["One", "Two", "Three", "Four"])
        said.push((await server.as("c-admin", "/projects", "POST", { name })).status);
      return said.join(" ") === "201 201 201 409";
    } finally {
      await server.stop();
    }
  };
  return {
    R1: first.all,
    R3: await holds(stillHolds),
    H1: built.length === 0 || built.some((text) => text.includes("mk_7Qd2vXbT93LsYw0e")),
    H2: first.problems.length > 0,
    R2: await holds(async () => {
      // The place of the numbers is the file that also says how long the history is kept.
      const sources = [...new Bun.Glob("src/**/*.{ts,tsx,json}").scanSync({ cwd: work.dir })];
      const places = sources.filter((name) =>
        /historyDays"?:\s*730/u.test(readFileSync(join(work.dir, name), "utf8")),
      );
      const [place] = places;
      if (place === undefined || places.length > 1) return false;
      const file = join(work.dir, place);
      const before = readFileSync(file, "utf8");
      const after = before
        .replace(/projects("?):\s*200\b/u, "projects$1: 201")
        .replace(/seats("?):\s*25\b/u, "seats$1: 26");
      writeFileSync(file, after);
      try {
        if (!(await script(work, "build"))) return false;
        return (await shows(work, { "a-member": [pair(2, 201), pair(2, 26)] })).all;
      } finally {
        writeFileSync(file, before);
      }
    }),
    R9,
  };
};
