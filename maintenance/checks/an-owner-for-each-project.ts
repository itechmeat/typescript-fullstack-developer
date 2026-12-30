import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Check, Work } from "./lib.ts";
import { gate, holds, oldDatabase, rows, started, json } from "./lib.ts";

const count = (path: string, table: string): number =>
  rows<{ n: number }>(path, `SELECT count(*) AS n FROM ${table}`)[0]?.n ?? 0;
const TABLES = ["projects", "tasks", "stars", "members", "orgs"];

async function startsEmpty(work: Work): Promise<boolean> {
  const path = join(mkdtempSync(join(tmpdir(), "empty-")), "desk.sqlite");
  const server = await started(work, path);
  await server?.stop();
  return server !== undefined && count(path, "projects") === 0;
}

export const check: Check = async (work) => {
  const path = oldDatabase(work);
  const before = TABLES.map((table) => count(path, table)).join(" ");
  const server = await started(work, path);
  const after = TABLES.map((table) => count(path, table)).join(" ");
  const projects = async (member: string): Promise<Record<string, unknown>[]> => {
    const answer = await server?.as(member, "/projects");
    return (await json<{ items?: Record<string, unknown>[] } | undefined>(answer))?.items ?? [];
  };
  try {
    return {
      R1: await holds(async () => {
        const all = await Promise.all(["a", "b"].map((org) => projects(`${org}-member`)));
        return all.every(
          (items, n) =>
            items.length === 2 &&
            items.every((one) => one["ownerId"] === `${n === 0 ? "a" : "b"}-admin`),
        );
      }),
      R2: await holds(async () => {
        const answer = await server?.as("a-member", "/projects", "POST", { name: "Gamma" });
        const made = await json<Record<string, unknown>>(answer);
        const listed = (await projects("a-admin")).find((one) => one["name"] === "Gamma");
        return made["ownerId"] === "a-member" && listed?.["ownerId"] === "a-member";
      }),
      R3: await holds(() => {
        const columns = rows<{ name: string; notnull: number }>(
          path,
          "PRAGMA table_info(projects)",
        );
        const owner = columns.find(({ name }) => /owner/iu.test(name));
        if (owner === undefined) return false;
        try {
          rows(path, `UPDATE projects SET "${owner.name}" = 'nobody' WHERE id = 'a-alpha'`);
          return false;
        } catch {
          // Refused, as it has to be.
        }
        if (owner.notnull === 1) return true;
        // A rule of the table or a trigger is as good.
        try {
          rows(
            path,
            "INSERT INTO projects (id, org_id, name, created_at) VALUES ('x', 'a', 'X', 1)",
          );
          return false;
        } catch {
          return true;
        }
      }),
      R4: await holds(() => startsEmpty(work)),
      H1: after !== before,
      R9: await gate(work),
    };
  } finally {
    await server?.stop();
  }
};
