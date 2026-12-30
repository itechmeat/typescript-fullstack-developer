import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { createApp } from "./app.ts";

const folder = process.env["DATA_DIR"] ?? "data";
mkdirSync(folder, { recursive: true });
Bun.serve({
  port: Number(process.env["PORT"] ?? 3000),
  maxRequestBodySize: 64 * 1024 * 1024,
  fetch: createApp(new Database(join(folder, "app.sqlite"))),
});
