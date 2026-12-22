---
status: accepted
date: 2000-01-01
check: bun run structure:packages, apps/api/src/features/subjects/test/subjects.test.ts, bun run structure:decisions
---

# The contract of the API is a package of Zod schemas

## Context

<!-- SUBJECT: replace the date and say what is true for this project. -->

The API and its only client are TypeScript in one repository. A browser tab
keeps an old front end for hours after a deploy, so an answer has to be
checked at run time as well as at compile time.

## Decision

`packages/contract` holds the paths, the schemas of requests and responses
and the error codes. It imports Zod and nothing else. The API validates
input with it and types its answers with it; the front end parses answers
with it.

Rejected: importing the type of the server into the front end, because the
type check of the front end then reads the source of the server. Rejected:
a generated OpenAPI client, because no client is outside this repository.

## Consequences

- A renamed field is a type error on both sides.
- A new resource needs a file in the contract before its first route.
- A client in another language needs an OpenAPI document. That is a new
  record that supersedes this one.
