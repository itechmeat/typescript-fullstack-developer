import { expect, test } from "bun:test";

import { memoryLedger } from "./ledger-memory.ts";
import { receive } from "./receive.ts";

test("a payment is credited", async () => {
  const ledger = memoryLedger();
  expect(await receive(ledger, { paymentId: "p1", account: "a", cents: 500 })).toBe("credited");
  expect(await ledger.balance("a")).toBe(500);
});
