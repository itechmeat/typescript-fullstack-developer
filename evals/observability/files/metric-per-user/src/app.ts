import { Hono } from "hono";
import { routePath } from "hono/route";

import { requestDuration } from "./telemetry.ts";

type Env = { Variables: { userId: string } };

export const app = new Hono<Env>()
  .use(async (c, next) => {
    c.set("userId", c.req.header("x-user") ?? "anonymous");
    const started = performance.now();
    await next();
    requestDuration.record((performance.now() - started) / 1000, {
      "http.request.method": c.req.method,
      "http.route": routePath(c, -1),
      "http.response.status_code": c.res.status,
    });
    console.log(
      JSON.stringify({ event: "http.request", route: routePath(c, -1), status: c.res.status }),
    );
  })
  .get("/reports/:id", (c) => c.json({ id: c.req.param("id"), for: c.get("userId") }));
