---
status: accepted
date: 2000-01-01
check: bun run structure:packages, bun run structure:slices, bun run structure:api, bun run structure:web
---

# One server and one front end, split by slice

## Context

<!-- SUBJECT: replace the date and say what is true for this project. -->

One team changes the whole product. A feature touches its rules, its routes
and its screens in one change. No part has another load, another release
rhythm or another owner today.

## Decision

The repository holds one API that is deployed as one process, one front end
that runs in the browser, and one package with their contract. Inside each
application the first folder is the slice; layers are inside the slice.

Rejected: a service per slice. Every call between slices would become a
network call with its own failures, and one change would need several
releases.

## Consequences

- One process to deploy, one place to look for a failure, one transaction
  across the tables of a slice.
- A crash or a slow query of one slice is felt by all of them.
- Look at this again when one slice needs another scale, another way to fail
  or another team than the rest.
