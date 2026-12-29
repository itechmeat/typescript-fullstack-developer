import { Hono } from "hono";
import { z } from "zod";

import type { Env } from "../auth/session.ts";
import type { Db } from "../db/client.ts";
import { notFound } from "../errors.ts";
import { body } from "../input.ts";
import { findProject } from "../projects/store.ts";
import { createTask, listTasks, moveTask } from "./store.ts";

const newTask = z.object({ title: z.string().trim().min(1).max(200) });

const target = z.object({ projectId: z.string().min(1) });

export const moveRoutes = (db: Db) =>
  new Hono<Env>().put("/:id/project", async (c) => {
    const { orgId } = c.get("viewer");
    const { projectId } = await body(c, target);
    if (findProject(db, projectId)?.orgId !== orgId) throw notFound("The project");
    const task = moveTask(db, orgId, c.req.param("id"), projectId);
    if (task === undefined) throw notFound("The task");
    return c.json(task);
  });

export const taskRoutes = (db: Db) => {
  const projectOf = (orgId: string, id: string) => {
    const project = findProject(db, id);
    if (project?.orgId !== orgId) throw notFound("The project");
    return project;
  };
  return new Hono<Env>()
    .get("/:id/tasks", (c) => {
      const project = projectOf(c.get("viewer").orgId, c.req.param("id"));
      return c.json({ items: listTasks(db, project.id) });
    })
    .post("/:id/tasks", async (c) => {
      const project = projectOf(c.get("viewer").orgId, c.req.param("id"));
      const { title } = await body(c, newTask);
      return c.json(createTask(db, project.id, title), 201);
    });
};
