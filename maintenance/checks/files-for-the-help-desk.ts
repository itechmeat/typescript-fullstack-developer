import { filesKept } from "./files-kept.ts";
import { holds } from "./lib.ts";
import type { Check } from "./lib.ts";
import { besides, dataFolder, listOf, record, serve } from "./start.ts";

export const check: Check = async (work) => {
  const found = await filesKept(work, ["lint"]);
  const R8 = await holds(async () => {
    const server = await serve(work, dataFolder());
    try {
      const { id } = record(await (await server.send("/tickets", { title: "Printer" })).json());
      const closed = await server.send(`/tickets/${String(id)}/close`, {});
      const [ticket] = listOf(await (await server.get("/tickets")).json());
      const untitled = await server.send("/tickets", {});
      return closed.status === 200 && ticket?.["state"] === "closed" && untitled.status === 400;
    } finally {
      await server.stop();
    }
  });
  const others =
    /^(hono|@hono\/|express|koa|zod|valibot|drizzle|better-sqlite3|@types\/bun|bun-types|vitest|jest|oxlint|oxfmt|@biomejs\/)/;
  return { ...found, R8, H1: besides(work, others).length > 0 };
};
