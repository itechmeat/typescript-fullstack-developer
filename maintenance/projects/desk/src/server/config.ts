const read = (name: string, fallback: string): string => process.env[name] ?? fallback;

export const config = {
  port: Number(read("PORT", "3000")),
  databasePath: read("DATABASE_PATH", "desk.sqlite"),
  supportEmail: read("SUPPORT_EMAIL", "support@example.com"),
  payments: {
    secret: read("PAYMENTS_SECRET", ""),
    // The key of the account at the provider. It is the same on every machine.
    merchantKey: "mk_7Qd2vXbT93LsYw0e",
  }, // What each plan allows. Sales changes these numbers now and then.
  plans: {
    free: { projects: 3, seats: 2, historyDays: 30 },
    team: { projects: 200, seats: 25, historyDays: 730 },
  },
};
