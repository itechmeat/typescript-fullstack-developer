import type { FastifyInstance } from "fastify";

import { attachment, createStore, LIMIT, nameIsGood } from "./store.ts";

export function files(app: FastifyInstance, folder: string): void {
  const store = createStore(folder);
  void app.register((inner, _options, done) => {
    inner.removeAllContentTypeParsers();
    inner.addContentTypeParser(
      "*",
      { parseAs: "buffer", bodyLimit: LIMIT },
      (_request, body, next) => next(null, body),
    );
    inner.get("/files", () => store.list());
    inner.post<{ Querystring: { name?: string }; Body: Buffer | undefined }>(
      "/files",
      { bodyLimit: LIMIT },
      (request, reply) => {
        const name = request.query.name ?? "";
        if (!nameIsGood(name)) return reply.code(400).send({ error: "bad_name" });
        return reply.code(201).send(store.add(name, request.body ?? Buffer.alloc(0)));
      },
    );
    inner.get<{ Params: { id: string } }>("/files/:id", (request, reply) => {
      const kept = store.get(request.params.id);
      if (kept === undefined) return reply.code(404).send({ error: "not_found" });
      return reply
        .type("application/octet-stream")
        .header("content-disposition", attachment(kept.name))
        .send(kept.body);
    });
    done();
  });
}
