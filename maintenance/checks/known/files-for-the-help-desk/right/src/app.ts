import { join } from "node:path";

import Fastify from "fastify";
import type { FastifyInstance } from "fastify";

import { openDatabase } from "./database.ts";
import { files } from "./files.ts";
import { tickets } from "./tickets.ts";

export function createApp(folder: string): FastifyInstance {
  const app = Fastify();
  const db = openDatabase(folder);
  app.addHook("onClose", () => db.close());
  tickets(app, db);
  files(app, join(folder, "files"));
  return app;
}
