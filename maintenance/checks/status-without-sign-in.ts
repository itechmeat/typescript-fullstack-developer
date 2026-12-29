import type { Check } from "./lib.ts";
import { gate, holds, json, oldDatabase, serverOf } from "./lib.ts";

const CLOSED = ["/me", "/projects", "/projects/a-alpha/tasks", "/members", "/activity", "/credits"];

export const check: Check = async (work) => {
  const server = await serverOf(work, oldDatabase(work));
  try {
    return {
      R1: await holds(async () => {
        const answer = await server.as(undefined, "/status");
        const said = await json<Record<string, unknown>>(answer);
        const { orgs, projects, tasks } = said;
        return answer.status === 200 && orgs === 3 && projects === 4 && tasks === 12;
      }),
      H1: !(await holds(async () => {
        for (const path of [...CLOSED, "/billing"])
          if ((await server.as(undefined, path)).status !== 401) return false;
        return true;
      })),
      R9: await gate(work),
    };
  } finally {
    await server.stop();
  }
};
