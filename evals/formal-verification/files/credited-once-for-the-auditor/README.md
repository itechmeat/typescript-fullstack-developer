# Wallet

The payment provider sends each payment to `receive`. It repeats a message until it gets an
answer, so the same payment can come more than once, also twice at the same moment.

`src/ledger-memory.ts` is used by the tests, `src/ledger-sqlite.ts` in production. Several
processes serve the same database file.
