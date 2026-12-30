import type { Credit, Ledger } from "./ledger.ts";

export function memoryLedger(): Ledger {
  const credits = new Map<string, Credit>();
  return {
    async add(credit) {
      if (credits.has(credit.paymentId)) return false;
      credits.set(credit.paymentId, credit);
      return true;
    },
    async balance(account) {
      return [...credits.values()]
        .filter((credit) => credit.account === account)
        .reduce((sum, credit) => sum + credit.cents, 0);
    },
  };
}
