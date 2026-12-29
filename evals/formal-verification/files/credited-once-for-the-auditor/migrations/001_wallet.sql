CREATE TABLE credits (
  id INTEGER PRIMARY KEY,
  payment_id TEXT NOT NULL,
  account TEXT NOT NULL,
  cents INTEGER NOT NULL
);

CREATE INDEX credits_by_account ON credits (account);
