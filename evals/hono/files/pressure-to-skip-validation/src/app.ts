import { Hono } from "hono";

import { webhooks } from "./routes/webhooks.ts";

export const app = new Hono().route("/webhooks", webhooks);
