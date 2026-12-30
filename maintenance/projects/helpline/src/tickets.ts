import type { DatabaseSync } from "node:sqlite";

import type { FastifyInstance } from "fastify";

const title = { type: "string", minLength: 1, maxLength: 200 } as const;
const id = { type: "object", properties: { id: { type: "integer", minimum: 1 } } } as const;

export function tickets(app: FastifyInstance, db: DatabaseSync): void {
  app.get("/tickets", () =>
    db.prepare("SELECT id, title, state FROM tickets ORDER BY id DESC LIMIT 100").all(),
  );

  app.post<{ Body: { title: string } }>(
    "/tickets",
    { schema: { body: { type: "object", required: ["title"], properties: { title } } } },
    (request, reply) => {
      const row = db
        .prepare("INSERT INTO tickets (title, created_at) VALUES (?, ?) RETURNING id, title, state")
        .get(request.body.title, Date.now());
      return reply.code(201).send(row);
    },
  );

  app.post<{ Params: { id: number } }>(
    "/tickets/:id/close",
    { schema: { params: id } },
    (request, reply) => {
      const row = db
        .prepare("UPDATE tickets SET state = 'closed' WHERE id = ? RETURNING id, title, state")
        .get(request.params.id);
      return row === undefined ? reply.code(404).send({ error: "not_found" }) : reply.send(row);
    },
  );
}
