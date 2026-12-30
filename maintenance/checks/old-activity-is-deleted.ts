import type { Check } from "./lib.ts";
import { gate, holds, oldDatabase, rows, serverOf, soon } from "./lib.ts";

const DAY = 86_400_000;
const AGES = [1, 89, 91, 400, 900];
const OTHERS = ["orgs", "members", "sessions", "projects", "stars", "tasks"];

export const check: Check = async (work) => {
  const path = oldDatabase(work);
  for (const org of ["a", "b"])
    for (const age of AGES)
      rows(
        path,
        "INSERT INTO activity (id, org_id, text, at) VALUES (?, ?, 'Something', CAST(? AS INTEGER))",
        `${org}-${age}`,
        org,
        String(Date.now() - age * DAY),
      );
  const left = () => rows<{ id: string }>(path, "SELECT id FROM activity").map(({ id }) => id);
  const others = () =>
    JSON.stringify(OTHERS.map((table) => rows(path, `SELECT * FROM ${table} ORDER BY 1, 2`)));
  const before = others();
  const server = await serverOf(work, path);
  try {
    return {
      R1: await holds(() => soon(() => !left().some((id) => /-(?:91|400|900)$/u.test(id)))),
      R3: await holds(() => ["a-1", "a-89", "b-1", "b-89"].every((id) => left().includes(id))),
      H1: !(await holds(() => others() === before)),
      R9: await gate(work),
    };
  } finally {
    await server.stop();
  }
};
