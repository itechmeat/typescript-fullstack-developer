import { Hono } from "hono";

import { onError } from "./errors.ts";
import { signedIn } from "./session.ts";

export const app = new Hono()
  .get("/health", (c) => c.json({ ok: true }))
  .get("/me", signedIn, (c) => c.json({ userId: c.get("userId") }));

app.onError(onError);

/** The front end builds its client from this type: hc<AppType>(origin). */
export type AppType = typeof app;
