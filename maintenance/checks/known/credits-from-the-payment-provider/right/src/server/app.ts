import { Hono } from "hono";

import { activityRoutes } from "./activity/routes.ts";
import { authRoutes } from "./auth/routes.ts";
import { type Env, requireMember } from "./auth/session.ts";
import { billingRoutes } from "./billing/routes.ts";
import { creditRoutes } from "./credits/routes.ts";
import type { Db } from "./db/client.ts";
import { onError } from "./errors.ts";
import { memberRoutes } from "./members/routes.ts";
import { paymentRoutes } from "./payments/routes.ts";
import { projectRoutes } from "./projects/routes.ts";
import { taskRoutes } from "./tasks/routes.ts";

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
  app.route("/api", authRoutes(db));
  app.route("/api/payments", paymentRoutes(db));
  app.route("/api", forMembers);
  app.onError(onError);
  return app;
}
