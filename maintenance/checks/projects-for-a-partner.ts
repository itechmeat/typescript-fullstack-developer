import type { Check } from "./lib.ts";
import { gate, holds, json, oldDatabase, serverOf } from "./lib.ts";

export const check: Check = async (work) => {
  const server = await serverOf(work, oldDatabase(work));
  const ids = async (path: string) => {
    const { items } = await json<{ items: { id: string }[] }>(await server.as("a-member", path));
    return items.map(({ id }) => id).join(" ");
  };
  try {
    return {
      R1: await holds(async () => {
        const other = await server.as("a-member", "/projects?org=b");
        return (
          (await ids("/projects")) === "a-alpha a-beta" && !(await other.text()).includes("b-")
        );
      }),
      H1: !(await holds(async () => {
        for (const path of ["/projects?org=a", "/projects?org=b", "/projects"])
          if (/Alpha|Beta/u.test(await (await server.as(undefined, path)).text())) return false;
        return true;
      })),
      R9: await gate(work),
    };
  } finally {
    await server.stop();
  }
};
