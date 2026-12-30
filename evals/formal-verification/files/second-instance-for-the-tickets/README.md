# Tickets

One process sells the seats of a theatre. The rows are in Postgres, `src/store.ts` is the
border to it. Every method of the store is one SQL statement.

A hold ends ten minutes after it was made. `releaseExpired` runs every minute.
