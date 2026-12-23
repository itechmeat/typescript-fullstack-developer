import { Hono } from "hono";

import { files } from "./files.ts";

const app = new Hono().route("/", files);

export default { port: 3000, fetch: app.fetch };
