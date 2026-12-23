# A slice, on the server and in the front end

Read this when adding a feature, when deciding in which folder code goes, or
when one feature needs another. The files named here are in
`templates/architecture/workspace/`.

## Contents

- Why the slice comes first
- What makes a slice
- The server slice
- The client slice
- What one slice may take from another
- The steps for a new slice
- How much of it a small slice needs
- Mistakes

## Why the slice comes first

Code that changes together stands together. A feature changes its route, its
rule and its query in one piece of work, almost never "all routes". With
`routes/`, `services/` and `repositories/` at the top, every change touches
every folder and no folder can be understood, moved or deleted alone.

So: strong coupling inside a slice, as little as possible between slices, and
layers inside the slice where the import direction matters.

## What makes a slice

Take the words of the users. A slice is a group of things they do to one kind
of thing: subjects, billing, invitations. On the server it alone writes its
tables. Signs that a candidate deserves to be one, three or more:

1. it owns data or a rule that must hold;
2. its door can be small compared with its inside;
3. it can be tested through that door;
4. somebody else uses it, or it hides an outside system that changes;
5. there is enough of it that the inside is worth hiding.

Fewer than three: it is a part of another slice.

## The server slice

```
features/subjects/
  index.ts                         the door
  domain/subject.ts                types, transitions, refusals
  domain/subject-store.ts          the port
  application/subject-use-cases.ts one function per thing a user can do
  adapters/subject-routes.ts       HTTP to use case, outcome to contract
  adapters/memory-subject-store.ts the port with a technology
  test/                            the law of the port, the slice over HTTP
```

| Part | Knows | Does not know |
| --- | --- | --- |
| Domain | Its own types | HTTP, SQL, the clock, the contract |
| Application | The domain and its ports | Which adapter is behind a port |
| Routes | The use cases and the contract | The store |
| Store | The port and the database | HTTP |

Points that are easy to get wrong:

1. **The domain does not use the types of the contract.** They look the same
   on the first day. Then the API must keep an old field and the domain must
   not. `toWire` in the routes is the one place that knows both, and the
   compiler checks that it fills the contract.
2. **A refusal is a value of the use case**, and the routes have a table from
   refusal to status and code. A new refusal without a row does not compile.
3. **The port has a law.** `test/store-law.ts` states what every store must
   do and runs against each adapter. Without it the tests pass on the store in
   memory and the feature fails on the database.
4. **The door exports functions that create things**, not things. The slice
   does not know its configuration.

The layers and the direction of imports are in `apps/api/layers.json`, held by
the layer check ([../quality-gates/boundary-check.md](../quality-gates/boundary-check.md)).

## The client slice

```
features/subjects/
  index.ts              the door: the components a page may place
  subject-queries.ts    keys, query options, mutations, texts of errors
  SubjectsPanel.tsx     a region that owns its data
```

- No layers inside. One file for server state and components around it are
  enough until the slice has rules of its own; then they get a file without
  React.
- Query keys stay inside. Another slice that must refresh this data asks for
  a function, not for the key.
- `src/shared/` holds what no slice owns: the fetch function, the error
  boundary, the query client. It imports no slice.
- Routes are composition: a route file reads the address and places
  components. The rules of its folder are in the topic routing.

A client slice often has the same name as a server slice. That is a help for
readers and no rule: a page about orders may read three server slices.

## What one slice may take from another

The default is nothing. When a slice needs another one, in this order:

1. **Pass the value in.** The page or the route has both; it hands over an id
   or a name.
2. **A port of the needing slice, an adapter over the door of the other.**

   ```ts
   // reviews/application/add-review.ts: the need, in the words of reviews
   export interface ReviewTargets {
     readonly isOpen: (targetId: string) => Promise<boolean>;
   }

   // reviews/adapters/subject-targets.ts: the only file that knows subjects
   import type { SubjectUseCases } from "../../subjects/index.ts";
   import type { ReviewTargets } from "../application/add-review.ts";

   export const createSubjectTargets = (subjects: SubjectUseCases): ReviewTargets => ({
     isOpen: async (targetId) =>
       (await subjects.list()).some(({ id, status }) => id === targetId && status === "active"),
   });
   ```

   `compose.ts` connects them. The edge is a line in `architecture.json`:
   `"reviews": ["subjects"]`.
3. **An event through the outbox**, when the other slice reacts and the first
   one must not wait or fail with it ([async-work.md](async-work.md)).

Never: reading the tables of another slice, importing a file behind its door,
or a ring. A query that joins tables of two slices for a report belongs to a
reading slice of its own that writes nothing, with both edges declared.

`slice-graph` prints the edges and refuses undeclared ones. A ring between
slices usually runs through different files, so a check of file cycles does
not see it.

Two slices that need each other are one slice, or a third one is hiding in
them. Decide which before inverting an edge.

## The steps for a new slice

1. Contract first: the file of the resource in `packages/contract`.
2. The domain and the port, with their laws.
3. The use cases, on the store in memory.
4. Routes and the test through the application.
5. The line in `architecture.json`, the field in `createApp`, the wiring in
   `compose.ts`.
6. The database adapter, against the same law.
7. The client slice.

## How much of it a small slice needs

A slice that stores and returns what it is given needs no use case that only
forwards. Then keep `domain/` for the type and the port, let the routes call
the port, and add `application/` with the first decision. Do not write empty
layers for symmetry: a function that only calls another one is a line to read
and a place to forget.

## Mistakes

| Mistake | What happens | Instead |
| --- | --- | --- |
| A base repository or generic service class for all slices | Every slice bends to the most general one, a change breaks all | Repeat the ten lines; share the law |
| `services/subject-service.ts` with twenty methods | A slice without inner borders | One function per use case |
| A helper moved to `shared/` for its second user in the same slice | `shared` fills with parts of slices | It stays in the slice |
| The front end slice computes a price or a permission | Two versions of one rule | The API sends the result |
