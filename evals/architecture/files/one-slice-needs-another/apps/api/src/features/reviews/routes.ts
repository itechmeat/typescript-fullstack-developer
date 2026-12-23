import { Hono } from "hono";

import type { Reviews } from "./reviews.ts";

export const reviewRoutes = (reviews: Reviews) =>
  new Hono()
    .get("/:subjectId", (c) => c.json(reviews.of(c.req.param("subjectId"))))
    .post("/:subjectId", async (c) => {
      const body: unknown = await c.req.json().catch(() => undefined);
      if (typeof body !== "object" || body === null || !("text" in body)) {
        return c.json({ error: "text is missing" }, 400);
      }
      if (typeof body.text !== "string" || body.text.trim() === "") {
        return c.json({ error: "text is empty" }, 400);
      }
      return c.json(reviews.write(c.req.param("subjectId"), body.text), 201);
    });
