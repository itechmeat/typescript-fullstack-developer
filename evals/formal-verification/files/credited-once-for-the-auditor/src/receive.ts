import type { Credit, Ledger } from "./ledger.ts";

export async function receive(ledger: Ledger, credit: Credit): Promise<"credited" | "repeated"> {
  return (await ledger.add(credit)) ? "credited" : "repeated";
}
