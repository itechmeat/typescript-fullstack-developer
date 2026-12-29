import type { DatabaseSync } from "node:sqlite";

import { Router } from "express";

import { announce } from "./announce.ts";

interface Member {
  id: number;
  name: string;
  points: number;
}

export function members(db: DatabaseSync): Router {
  const router = Router();
  const find = (id: number) =>
    db.prepare("SELECT id, name, points FROM members WHERE id = ?").get(id) as Member | undefined;

  router.post("/members", (request, response) => {
    const { name, points = 0 } = request.body as { name: string; points?: number };
    const row = db
      .prepare("INSERT INTO members (name, points) VALUES (?, ?) RETURNING id, name, points")
      .get(name, points);
    response.status(201).json(row);
  });

  router.get("/members/:id", (request, response) => {
    const member = find(Number(request.params.id));
    if (member === undefined) response.status(404).json({ error: "not_found" });
    else response.json(member);
  });

  router.post("/members/:id/reward", async (request, response) => {
    const { points } = request.body as { points: number };
    const member = find(Number(request.params.id));
    if (member === undefined) return void response.status(404).json({ error: "not_found" });
    await announce(`${member.name} gets ${points} points`);
    db.prepare("UPDATE members SET points = ? WHERE id = ?").run(member.points + points, member.id);
    response.json(find(member.id));
  });

  return router;
}
