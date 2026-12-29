import { createLedger } from "./ledger.ts";
import type { Database } from "./ledger.ts";

const no = (status: number, error: string) => Response.json({ error }, { status });

export function createApp(db: Database) {
  db.exec(
    "CREATE TABLE IF NOT EXISTS members (id INTEGER PRIMARY KEY, name TEXT NOT NULL, points INTEGER NOT NULL)",
  );
  const ledger = createLedger(db);
  return async (request: Request): Promise<Response> => {
    const { pathname } = new URL(request.url);
    const [, id, list] = /^\/members\/(\d+)(\/transfers)?$/.exec(pathname) ?? [];
    if (request.method === "GET" && id !== undefined) {
      if (!ledger.known(Number(id))) return no(404, "not_found");
      if (list !== undefined) return Response.json(ledger.history(Number(id)));
      return Response.json(
        db.prepare("SELECT id, name, points FROM members WHERE id = ?").get(Number(id)),
      );
    }
    if (request.method !== "POST") return no(404, "not_found");
    const body: unknown = await request.json().catch(() => undefined);
    if (pathname === "/transfers") {
      const { status, body: said } = ledger.transfer(body);
      return Response.json(said, { status });
    }
    if (pathname !== "/members") return no(404, "not_found");
    const { name, points } = (typeof body === "object" && body !== null ? body : {}) as Record<
      string,
      unknown
    >;
    if (typeof name !== "string" || !Number.isSafeInteger(points) || Number(points) < 0)
      return no(400, "bad_member");
    const made = db
      .prepare("INSERT INTO members (name, points) VALUES (?, ?) RETURNING id, name, points")
      .get(name, Number(points));
    return Response.json(made, { status: 201 });
  };
}
