# Schemas shared by server and client, and data that outlives a release

Read this when the server and the client use the same schema, when a
stored shape or a message shape changes, or when a contract must change
without breaking the other side.

Templates: `templates/zod/contract.ts`, `templates/zod/stored.ts`.
Script: `scripts/zod/contract-diff.ts`.

## Contents

- One contract module
- What each side does with it
- Changing a shared schema
- Versioned stored data
- Read, change, write back
- Messages in queues
- Mistakes agents make

## One contract module

Put the schemas both sides use in one module (or one package of the
workspace, with `isolatedDeclarations` off) that imports only Zod:

1. No database client, no environment, no server framework, no browser
   API. A client bundle that imports the contract then pulls in nothing
   else, and no server secret can reach the browser through it.
2. Request schemas are strict, response schemas strip
   ([objects-and-unions.md](objects-and-unions.md)).
3. A value without a JSON form crosses as a codec: dates as ISO text,
   large integers as text, bytes as base64
   ([refinements-transforms-codecs.md](refinements-transforms-codecs.md)).
4. Ids are branded, so an order id cannot be sent where a user id goes.
5. The module exports the schemas and the types of both sides:
   `z.input` for what is sent, `z.output` for what is used.

Rules that only the server can check (a unique email, a permission) stay
out of the shared schema. Put them in the handler after the parse: they
need the database, and the client cannot run them.

## What each side does with it

| Step | Server | Client |
| --- | --- | --- |
| Request | `safeParseAsync` the body; 400 on failure | Type the body with `z.input`; validate the form with the same schema for early feedback |
| Response | `z.encode` with the response schema before sending | `safeParse` the response; a failure is reported, not ignored |

The server stays the authority: a check on the client is for the user's
convenience and is never trusted. The client parses responses because the
network is a border for it too, and because the server it talks to may be
older or newer than its own bundle.

## Changing a shared schema

The server and its clients do not update at the same moment: open tabs,
cached bundles and installed apps keep old code for days. Every change
must work with both versions on the other side.

| Change | Safe in one release | How to do it |
| --- | --- | --- |
| Add an optional request field | when the server is released first | A strict request schema of an old server refuses the new key |
| Add a required request field | no | Add it optional with a default, make clients send it, then require it |
| Add a response field | yes, with stripping clients | New clients read it as optional until every server sends it. Strict clients break: another reason responses strip |
| Remove a response field | no | Stop reading it in clients first, release, then remove it |
| Change a type (a number becomes text) | no | Accept both: `z.union([z.int(), centsText])`, where `centsText` is checked text piped to a number. Senders move one by one, and retries bring the old form back |
| Tighten a check (shorter max, new pattern) | no | Old clients send what is now refused; accept both for a period |
| Add an enum value to a response | no | The `z.enum` of an old client refuses the whole response. Release clients that accept an unknown value first |
| Rename a field | no | Add the new one, write both, read the new one, remove the old one |

Save a snapshot of the contract with
`bun scripts/zod/contract-diff.ts snapshot src/contract.ts --out contract.snapshot.json`
and keep it in the repository. Before merging a change, run
`check ... --against contract.snapshot.json`: it lists what breaks old
data (direction `data`) and what breaks old readers (direction
`readers`). Refinements, the flags of a regular expression and the protocol
of `z.httpUrl()` are not compared; a clean result covers the shape only.
A new optional field of a stripping object is a note, not a break: only a
writer that already sent that key with another type is refused. On a loose
object it is a break, because the old schema kept the value.

## Versioned stored data

Data written by an old release is still read by the new one: rows with
JSON columns, files, caches, browser storage, backups. The pattern of
`templates/zod/stored.ts`:

1. Every stored document has a `version` field with a literal number.
   Documents written before versioning are read as version 1 through an
   optional literal.
2. Each version keeps its own schema, frozen. A change of shape adds a
   new schema and one upgrade step from the previous version; old schemas
   are never edited.
3. Reading parses with a discriminated union on `version` and runs the
   upgrade steps to the latest shape. Code works only with the latest.
4. Writing writes one shape, checked by its schema: the latest, once every
   running release can read it.
5. An unknown version (from a newer release, during a rolling deploy) is
   refused. Guessing would corrupt it.
   **So a new shape takes two releases** when old and new code run side by
   side, or when the release may be rolled back: the first reads both shapes
   and still writes the old one, the second writes the new one. A single
   release that writes at once breaks the read of every instance that is still
   on the old code.
   When the old schema is a plain `z.object`, it ignores a key it does not know
   (run on 4.6.7), so the first release can already store a new field next to
   the old shape, and the feature works at once. What is left is that an old
   instance that writes the document back drops the key.
6. Each version has a fixture copied from real data and a test that it
   upgrades. The fixtures are never edited either.

**A shape that is stored without a version and is asked for in words** ("the
document becomes `{ a, b }`") stays the shape that was asked for. When the old
and the new one can be told apart by a required key, read both with a union
and one upgrade function, and name the version field in the report as the next
step. Add the field yourself when they cannot be told apart, or when a third
shape is due. Fields that did not change are one schema object that both
versions spread, so a later rule is not written twice.

A migration that rewrites all rows is still useful, but it does not
remove the need to read old versions: caches, queues, backups and client
storage are not migrated by it.

A change that only adds an optional field may stay in the same version when
no older code writes the document back: old documents still parse. Where an
old instance may rewrite it, see "Read, change, write back" below. Removing, renaming, retyping or tightening a
field needs a new version. `contract-diff.ts` on the module of stored
schemas tells which case a change is.

## Read, change, write back

Stripping and old code together lose data. During a rolling deploy, an
old instance reads a document that a new instance wrote with an extra
field, strips the field, changes something else and writes the document
back: the new field is gone, and no error was raised.

1. When old code may rewrite a document and the field must not be lost, a new
   field means a new version.
   The old code then refuses the document instead of damaging it.
2. A path that must preserve fields it does not know (a proxy, a generic
   editor) reads with `z.looseObject`.

## Messages in queues

A message is stored data with a short life: producers and consumers are
deployed separately, and a message may wait in a queue across a release.

1. Version the message schema as above, and deploy consumers that read
   the new version before producers that write it.
2. Consumers use `safeParse`. A message that fails goes to a dead-letter
   queue with the issues, and the consumer goes on; one bad message must
   not stop a queue.
3. Event schemas are discriminated unions on the event type, so an
   unknown event type gives one clear issue.

## Mistakes agents make

| Mistake | What happens | Instead |
| --- | --- | --- |
| The contract imports the database schema or the env module | Server code and secrets end up in the client bundle | A contract module that imports only Zod |
| Editing the schema of an old stored version | Old documents no longer parse, or parse into the wrong shape | A new version and an upgrade step |
| New data without a version field | The next change of shape cannot tell old from new | A `version` literal from the first write |
| Treating an unknown version as the latest | Newer data is damaged by older code | Refuse it |
| Making a request field required in one release | Every old client fails | Optional with a default first |
| A queue consumer that throws on a bad message | The queue stops or retries forever | `safeParse` and a dead-letter queue |
