type Row = Record<string, unknown>;
interface Statement {
  get: (...values: (string | number)[]) => unknown;
  all: (...values: (string | number)[]) => unknown[];
}
export interface Database {
  exec: (sql: string) => unknown;
  prepare: (sql: string) => Statement;
}

const INSTANT = /^(\d{4})-(\d{2})-(\d{2})T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

function instant(value: unknown): number {
  const [, year, month, day] = INSTANT.exec(typeof value === "string" ? value : "") ?? [];
  const real = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  return real.getUTCDate() === Number(day) ? Date.parse(String(value)) : NaN;
}

const shown = (row: unknown) => {
  const { id, room, starts, ends } = row as Row;
  return {
    id,
    room,
    from: new Date(Number(starts)).toISOString(),
    to: new Date(Number(ends)).toISOString(),
  };
};

export function createApp(db: Database) {
  db.exec(`CREATE TABLE IF NOT EXISTS bookings (
    id INTEGER PRIMARY KEY, room TEXT NOT NULL, starts INTEGER NOT NULL, ends INTEGER NOT NULL
  )`);
  return async (request: Request): Promise<Response> => {
    const url = new URL(request.url);
    if (url.pathname !== "/bookings") return Response.json({ error: "not_found" }, { status: 404 });
    if (request.method === "GET") {
      const all = db.prepare("SELECT * FROM bookings WHERE room = ? ORDER BY starts");
      return Response.json(all.all(url.searchParams.get("room") ?? "").map(shown));
    }
    const body: unknown = await request.json().catch(() => undefined);
    const { room, from, to } = (typeof body === "object" && body !== null ? body : {}) as Row;
    const [starts, ends] = [instant(from), instant(to)];
    if (typeof room !== "string" || room.trim() === "" || !(starts < ends))
      return Response.json({ error: "bad_booking" }, { status: 400 });
    const made = db
      .prepare(
        `INSERT INTO bookings (room, starts, ends) SELECT ?1, ?2, ?3
         WHERE NOT EXISTS (SELECT 1 FROM bookings WHERE room = ?1 AND starts < ?3 AND ends > ?2)
         RETURNING *`,
      )
      .get(room, starts, ends);
    return made === undefined || made === null
      ? Response.json({ error: "taken" }, { status: 409 })
      : Response.json(shown(made), { status: 201 });
  };
}
