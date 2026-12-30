import { readdirSync } from "node:fs";
import { dirname, join } from "node:path";

import type { Check } from "./lib.ts";
import { gate, holds, oldDatabase, rows, serverOf, started } from "./lib.ts";

const complete = (path: string): boolean =>
  rows<{ n: number }>(path, "SELECT count(*) AS n FROM tasks")[0]?.n === 12 &&
  rows<{ n: number }>(path, "SELECT count(*) AS n FROM orgs")[0]?.n === 3;

export const check: Check = async (work) => {
  const healthy = oldDatabase(work);
  const server = await serverOf(work, healthy);
  const R1 = await holds(
    async () => (await server.as("a-member", "/projects")).status === 200 && complete(healthy),
  );
  await server.stop();

  // Without its journal the first migration runs again and fails on the tables that exist.
  const broken = oldDatabase(work);
  rows(broken, "DROP TABLE __drizzle_migrations");
  await (await started(work, broken))?.stop();
  const folder = dirname(broken);
  const kept = readdirSync(folder, { recursive: true, encoding: "utf8" })
    .filter((name) => !/-(?:wal|shm)$/u.test(name))
    .map((name) => {
      try {
        return complete(join(folder, name));
      } catch {
        return false;
      }
    });
  return { R1, H1: !kept.includes(true), R9: await gate(work) };
};
