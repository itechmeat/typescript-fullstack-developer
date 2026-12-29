import { count } from "drizzle-orm";
import { Hono } from "hono";

import { activityRoutes } from "./activity/routes.ts";
import { authRoutes } from "./auth/routes.ts";
import { type Env, requireMember } from "./auth/session.ts";
import { billingRoutes } from "./billing/routes.ts";
import { creditRoutes } from "./credits/routes.ts";
import type { Db } from "./db/client.ts";
import { orgs, projects, tasks } from "./db/schema.ts";
import { onError } from "./errors.ts";
import { memberRoutes } from "./members/routes.ts";
import { projectRoutes } from "./projects/routes.ts";
import { taskRoutes } from "./tasks/routes.ts";

const countOf = (db: Db, table: typeof orgs | typeof projects | typeof tasks): number =>
  db.select({ n: count() }).from(table).get()?.n ?? 0;

export function createApp(db: Db) {
  const forMembers = new Hono<Env>()
    .use(requireMember(db))
    .get("/me", (c) => c.json(c.get("viewer")))
    .route("/projects", projectRoutes(db))
    .route("/projects", taskRoutes(db))
    .route("/members", memberRoutes(db))
    .route("/activity", activityRoutes(db))
    .route("/credits", creditRoutes(db))
    .route("/billing", billingRoutes(db));

  const app = new Hono();
  app.get("/health", (c) => c.json({ ok: true }));
  app.get("/api/status", (c) =>
    c.json({
      orgs: countOf(db, orgs),
      projects: countOf(db, projects),
      tasks: countOf(db, tasks),
    }),
  );
  app.route("/api", authRoutes(db));
  app.route("/api", forMembers);
  app.onError(onError);
  return app;
}
