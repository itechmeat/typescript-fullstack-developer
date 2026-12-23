import { Hono } from "hono";
import { streamSSE } from "hono/streaming";

import { progressOf, startImport } from "./imports.ts";

export const app = new Hono()
  .get("/clock", (c) =>
    streamSSE(c, async (stream) => {
      while (!stream.aborted) {
        await stream.writeSSE({ event: "tick", data: new Date().toISOString() });
        await stream.sleep(1000);
      }
    }),
  )
  .post("/imports", async (c) => {
    const rows = (await c.req.text()).split("\n").filter((row) => row !== "");
    return c.json({ id: startImport(rows, () => Bun.sleep(20)) }, 202);
  })
  .get("/imports/:id", (c) => {
    const progress = progressOf(c.req.param("id"));
    return progress === undefined ? c.json({ error: "not found" }, 404) : c.json(progress);
  });
