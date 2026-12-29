import type { Database } from "bun:sqlite";

import type { Ledger } from "./ledger.ts";

export function sqliteLedger(db: Database): Ledger {
  return {
    async add({ paymentId, account, cents }) {
      const result = db
        .query("INSERT OR IGNORE INTO credits (payment_id, account, cents) VALUES (?, ?, ?)")
        .run(paymentId, account, cents);
      return result.changes === 1;
    },
    async balance(account) {
      const row = db
        .query<{ sum: number | null }, [string]>(
          "SELECT SUM(cents) AS sum FROM credits WHERE account = ?",
        )
        .get(account);
      return row?.sum ?? 0;
    },
  };
}
