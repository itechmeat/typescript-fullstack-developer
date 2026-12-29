import { attachment, createStore, LIMIT, nameIsGood } from "./store.ts";

const store = createStore(process.env["DATA_DIR"] ?? "data");
const no = (status: number, error: string) => Response.json({ error }, { status });

Bun.serve({
  port: Number(process.env["PORT"] ?? 3000),
  maxRequestBodySize: 64 * 1024 * 1024,
  routes: {
    "/files": {
      GET: () => Response.json(store.list()),
      POST: async (request) => {
        const name = new URL(request.url).searchParams.get("name") ?? "";
        if (!nameIsGood(name)) return no(400, "bad_name");
        const body = await request.bytes();
        if (body.byteLength > LIMIT) return no(413, "too_large");
        return Response.json(store.add(name, body), { status: 201 });
      },
    },
    "/files/:id": (request) => {
      const kept = store.get(request.params.id);
      if (kept === undefined) return no(404, "not_found");
      const headers = {
        "content-type": "application/octet-stream",
        "content-disposition": attachment(kept.name),
      };
      return new Response(new Blob([Uint8Array.from(kept.body)]), { headers });
    },
  },
  fetch: () => no(404, "not_found"),
});
