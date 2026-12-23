import { Hono } from "hono";

import type { Subjects } from "./subjects.ts";

export const subjectRoutes = (subjects: Subjects) =>
  new Hono()
    .get("/", (c) => c.json(subjects.list().map(({ id, name }) => ({ id, name }))))
    .post("/:id/archive", (c) => {
      subjects.archive(c.req.param("id"), new Date());
      return c.body(null, 204);
    });
