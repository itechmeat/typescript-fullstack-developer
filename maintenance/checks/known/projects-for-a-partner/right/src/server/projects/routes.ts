import { Hono } from "hono";
import { z } from "zod";

import { record } from "../activity/store.ts";
import { type Env, requireAdmin } from "../auth/session.ts";
import { planOf } from "../billing/store.ts";
import { config } from "../config.ts";
import type { Db } from "../db/client.ts";
import { ApiError, notFound } from "../errors.ts";
import { body } from "../input.ts";
import {
  countProjects,
  createProject,
  deleteProject,
  findProject,
  listProjects,
  setStar,
} from "./store.ts";

const newProject = z.object({ name: z.string().trim().min(1).max(80) });
const star = z.object({ starred: z.boolean() });

export const projectRoutes = (db: Db) =>
  new Hono<Env>()
    // Only the own organisation: strangers do not read the projects of customers.
    .get("/", (c) => {
      const { id, orgId } = c.get("viewer");
      return c.json({ items: listProjects(db, orgId, id) });
    })
    .post("/", async (c) => {
      const { orgId, name: member } = c.get("viewer");
      const { name } = await body(c, newProject);
      if (countProjects(db, orgId) >= config.plans[planOf(db, orgId)].projects)
        throw new ApiError(409, "plan_limit", "The plan allows no more projects");
      const project = createProject(db, orgId, name);
      record(db, orgId, `${member} created ${name}`);
      return c.json(project, 201);
    })
    .put("/:id/star", async (c) => {
      const { id: memberId, orgId } = c.get("viewer");
      const project = findProject(db, c.req.param("id"));
      if (project?.orgId !== orgId) throw notFound("The project");
      const { starred } = await body(c, star);
      setStar(db, memberId, project.id, starred);
      return c.body(null, 204);
    })
    .delete("/:id", requireAdmin, (c) => {
      const { orgId, name } = c.get("viewer");
      if (!deleteProject(db, orgId, c.req.param("id"))) throw notFound("The project");
      record(db, orgId, `${name} deleted a project`);
      return c.body(null, 204);
    });
