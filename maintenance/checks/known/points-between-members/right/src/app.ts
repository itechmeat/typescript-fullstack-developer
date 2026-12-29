import express from "express";
import type { Express } from "express";

import { openDatabase } from "./database.ts";
import { members } from "./members.ts";
import { transfers } from "./transfers.ts";

export function createApp(folder: string): Express {
  const app = express();
  app.use(express.json());
  const db = openDatabase(folder);
  app.use(members(db));
  app.use(transfers(db));
  return app;
}
