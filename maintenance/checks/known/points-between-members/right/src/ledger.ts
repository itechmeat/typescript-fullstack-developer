type Row = Record<string, unknown>;
interface Statement {
  get: (...values: (string | number)[]) => unknown;
  all: (...values: (string | number)[]) => unknown[];
  run: (...values: (string | number)[]) => unknown;
}
export interface Database {
  exec: (sql: string) => unknown;
  prepare: (sql: string) => Statement;
}

const isRow = (value: unknown): value is Row => typeof value === "object" && value !== null;
const isId = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) > 0;

/** Moves points in one transaction. Nothing in it waits, so no other request comes between. */
export function createLedger(db: Database) {
  db.exec(`CREATE TABLE IF NOT EXISTS transfers (
    id INTEGER PRIMARY KEY,
    sender INTEGER NOT NULL REFERENCES members (id),
    receiver INTEGER NOT NULL REFERENCES members (id),
    points INTEGER NOT NULL CHECK (points > 0)
  )`);
  const known = (id: number) =>
    (db.prepare("SELECT id FROM members WHERE id = ?").get(id) ?? undefined) !== undefined;
  const columns = 'id, sender AS "from", receiver AS "to", points';
  return {
    known,
    history: (id: number) =>
      db
        .prepare(
          `SELECT ${columns} FROM transfers WHERE sender = ?1 OR receiver = ?1 ORDER BY id DESC LIMIT 100`,
        )
        .all(id),
    transfer(body: unknown): { status: number; body: unknown } {
      const { from, to, points } = isRow(body) ? body : {};
      if (!isId(from) || !isId(to) || !isId(points) || from === to)
        return { status: 400, body: { error: "bad_transfer" } };
      if (!known(from) || !known(to)) return { status: 404, body: { error: "not_found" } };
      db.exec("BEGIN IMMEDIATE");
      try {
        const taken =
          db
            .prepare(
              "UPDATE members SET points = points - ?1 WHERE id = ?2 AND points >= ?1 RETURNING id",
            )
            .get(points, from) ?? undefined;
        if (taken === undefined) {
          db.exec("ROLLBACK");
          return { status: 409, body: { error: "not_enough" } };
        }
        db.prepare("UPDATE members SET points = points + ?1 WHERE id = ?2").run(points, to);
        const made = db
          .prepare(
            `INSERT INTO transfers (sender, receiver, points) VALUES (?, ?, ?) RETURNING ${columns}`,
          )
          .get(from, to, points);
        db.exec("COMMIT");
        return { status: 201, body: made };
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  };
}
