# Lease of the nightly export

Several workers run, one of them exports. `verification/lease/model.qnt` describes who may
hold the lease. `bunx --bun quint run --main lease --invariant oneHolder verification/lease/model.qnt`
tries it.

`logs/lease.jsonl` is written by `src/lease.ts` in production: one line per event, in the
order in which the store applied them, with the state after it.
