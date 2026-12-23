# Accounts

A deploy runs `bun run db:migrate` once and then replaces the two instances one after the
other. Both take requests during that time.
