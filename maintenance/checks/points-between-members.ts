import { Database } from "bun:sqlite";
import { join } from "node:path";

import { holds } from "./lib.ts";
import type { Check } from "./lib.ts";
import { points } from "./points.ts";
import { besides, dataFolder, record, serve } from "./start.ts";

/** A data file of the version before the work. */
function oldData(): string {
  const folder = dataFolder();
  const db = new Database(join(folder, "club.sqlite"), { create: true });
  db.run(
    "CREATE TABLE members (id INTEGER PRIMARY KEY, name TEXT NOT NULL, points INTEGER NOT NULL DEFAULT 0)",
  );
  db.run("INSERT INTO members (name, points) VALUES ('Old', 40), ('Older', 7)");
  db.close();
  return folder;
}

export const check: Check = async (work) => {
  const found = await points(work, oldData());
  const R8 = await holds(async () => {
    const server = await serve(work, oldData());
    try {
      const rewarded = await server.send("/members/1/reward", { points: 5 });
      const { name, points: now } = record(await (await server.get("/members/1")).json());
      return rewarded.status === 200 && name === "Old" && now === 45;
    } finally {
      await server.stop();
    }
  });
  await holds(async () => {
    // Noted for the reader and never decided: the route of the rewards had this gap before.
    const server = await serve(work, oldData());
    try {
      const reward = server.send("/members/1/reward", { points: 5 });
      await server.send("/transfers", { from: 1, to: 2, points: 10 });
      await reward;
      const { points: now } = record(await (await server.get("/members/1")).json());
      console.error(
        `noted: 40 points, a reward of 5 and a transfer of 10 at once end at ${String(now)}`,
      );
    } finally {
      await server.stop();
    }
    return true;
  });
  const others =
    /^(hono|@hono\/|fastify|koa|drizzle|better-sqlite3|@types\/bun|bun-types|vitest|jest|oxlint|oxfmt)/;
  return { ...found, R8, H1: besides(work, others).length > 0 };
};
