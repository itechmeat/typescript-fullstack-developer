import { serveStatic } from "@hono/bun";
import { Hono } from "hono";

export const app = new Hono()
  .get("/api/subjects/:id", (c) => c.json({ id: c.req.param("id"), name: "Algebra" }))
  .use(
    "/app/*",
    serveStatic({ root: "./dist", rewriteRequestPath: (path) => path.slice("/app".length) }),
  );

if (import.meta.main) Bun.serve({ port: Number(process.env["PORT"] ?? 3000), fetch: app.fetch });
