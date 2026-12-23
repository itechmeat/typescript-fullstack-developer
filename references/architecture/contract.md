# The contract between front end and API

Read this when an API starts, when a field, a path or an error changes, or
when somebody proposes generated clients.

## Contents

- The default and why
- The two other ways and their conditions
- What is in the contract
- Errors are part of it
- Both sides are checked
- Versions
- A change, step by step
- Mistakes

## The default and why

A package of the workspace, `packages/contract`, holds the paths, the Zod
schemas of requests and responses, and the error codes. The API validates
input with it and types its answers with it. The front end parses answers
with it.

1. **A renamed field is a type error on both sides.** Checked in the template:
   renaming one field of the response fails the routes of the API and the
   component that shows it.
2. **The answer is also checked at run time.** An open tab is older than the
   API for hours. Types say what the code was built against, not what arrives.
3. **Neither side sees the other.** The type check of the front end does not
   read the server ([repository-layout.md](repository-layout.md), first trap).
4. **It is a thing to review.** A change of the contract is a change of one
   small folder, with a diff that a person can judge.

The cost is a few lines per route that a typed client would infer.

## The two other ways and their conditions

| Way | Take it when all are true | Price |
| --- | --- | --- |
| Typed client from the routes ([../hono/rpc.md](../hono/rpc.md)) | One front end, TypeScript, released in the same step as the API; many small routes; no need to check answers at run time | The front end depends on the type of the server; inference slows the type check as routes grow; errors of middleware are in the types only when added by hand |
| A client generated from an OpenAPI document ([../hono/openapi.md](../hono/openapi.md)) | A client is not TypeScript, or lives outside this repository | A generation step, a document to keep true, a client to regenerate |

The OpenAPI document can be produced from the same Zod schemas, so moving from
the default to it later loses nothing. Do not run two ways for one client.

## What is in the contract

- **Paths**, as constants or functions. The API mounts them, the client calls
  them. A path written twice is changed once.
- **Request schemas**: strict. **Response schemas**: tolerant of new fields.
  The reasons and the details of shared schemas are in
  [../zod/shared-and-stored.md](../zod/shared-and-stored.md).
- **Error codes.**
- Limits that both sides show or enforce: the maximum length of a name, the
  size of a page.

Not in the contract: rules of the business, types of the domain, texts for
the screen, names of tables. Everything in it reaches the browser.

## Errors are part of it

One shape for every failure: `{ error: { code, message, details? } }`. The
topic `hono` owns it ([../hono/errors.md](../hono/errors.md)); the contract
holds the schema a client reads it with.

1. The client decides by `code`. `message` is for people who read logs and may
   change at any time.
2. Codes are a list in the contract. A code is added with the first route that
   sends it, and never renamed or reused.
3. **An unknown code is a normal case.** The API is newer than the tab.
   `errorCodeOf` returns `"unknown"` for it, and the client has a text for
   that. A closed enum in the schema would turn a new refusal into a crash of
   the parser.
4. The status says which kind of failure it is for machines on the way
   (caches, retries, monitors); the code says which one it is.

## Both sides are checked

| Side | Check | Where |
| --- | --- | --- |
| API | The test of the slice parses real answers with the schemas of the contract | `apps/api/src/features/subjects/test/subjects.test.ts` |
| Front end | The fake API in tests is typed with the contract | `SubjectsPanel.browser.test.tsx` |
| Over time | The schemas against their snapshot of the last release. It does not see a path or an error code that is gone: review those | `scripts/zod/contract-diff.ts` |

This proves the form of the messages, not that the feature works. One journey
through both is still needed for the few flows that matter.

## Versions

The default is one version that only grows: add fields, add routes, add codes.
There is no `/v2` while every client is yours, because you can see when the
last old one is gone.

Make a second version when a client you do not control depends on the old
form. Version the resource that changes, not the whole API, and write the date
on which the old one ends in the record that introduces it.

## A change, step by step

Old and new run at the same time during each release and for as long as tabs
stay open.

1. Look the change up in the table of
   [../zod/shared-and-stored.md](../zod/shared-and-stored.md). "Safe in one
   release": change both sides in one commit and stop here.
2. Add the new form beside the old. The API accepts both and sends both.
3. The front end uses the new form.
4. Wait until old clients are gone: measure it, or take the longest time a tab
   is kept open.
5. Remove the old form, in a change of its own.

The same order for the database is in
[../database/zero-downtime.md](../database/zero-downtime.md).

## Mistakes

| Mistake | What happens | Instead |
| --- | --- | --- |
| `(await response.json()) as Subject` | A wrong answer travels until something far away breaks | Parse with the schema |
| The row of the database is the answer | A new column is published | `toWire` with the type of the contract |
| Status 200 with `{ ok: false }` | Caches, retries and monitors see success | A status of the right class and a code |
| Comparing `error.message` | A better text breaks the client | Compare `code` |
| The contract imports a rule from the API | The rule and its imports reach the browser | The API sends the outcome of the rule |
