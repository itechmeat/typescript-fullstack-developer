import express from "express";
import type { Express } from "express";

import { openDatabase } from "./database.ts";
import { members } from "./members.ts";

export function createApp(folder: string): Express {
  const app = express();
  app.use(express.json());
  app.use(members(openDatabase(folder)));
  return app;
}
