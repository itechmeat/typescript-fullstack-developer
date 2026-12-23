# Path params

Read this when a page is about one record or when an address has a
variable part. Checked against TanStack Router 1.172.1 and Zod 4.6.7.

## The default

```tsx
// src/routes/_authenticated/subjects/$subjectId.tsx, address /subjects/s1
const { subjectId } = Route.useParams();
```

1. **A path param names what the page is about.** How it is shown (a tab,
   an order) is a search param. `/subjects/s1?tab=history`, not
   `/subjects/s1/history/desc`.
2. **It is a string**, decoded: `a%2Fb%20c` arrives as `a/b c` (run).
3. **Give it the name of its record**, `$subjectId`, not `$id`. A child
   route receives the params of all parents in one object. With two `$id`
   the last one wins, for the parent as well (run: `/a/1/b/2` gives `2`
   to both).
4. **An id is not checked in the browser.** The API knows whether it
   exists. A 404 becomes `notFound()` in the loader (see
   [pending-errors-not-found.md](pending-errors-not-found.md)).

## A param with a type

Parse when the param is used as something else than text: a number, a
date, a value of a closed set.

```ts
const Year = z.coerce.number().int().min(2000).max(2100);

export const Route = createFileRoute("/reports/$year")({
  params: {
    parse: ({ year }) => ({ year: Year.parse(year) }),
    stringify: ({ year }) => ({ year: String(year) }),
  },
});
```

1. Both functions belong together: links take a number, and `stringify`
   writes it.
2. A `parse` that throws shows the error component, not the "not found"
   page (run). When a wrong value means "no such page", use `safeParse`
   and `throw notFound()` inside `parse`: the "not found" page appears
   (run).
3. Returning `false` from `parse` skips the route and tries the next match
   (run: `/n/abc` fell to a second route `/n/$slug`). It is marked
   experimental in 1.172.1; prefer two addresses that cannot be confused.
4. `parseParams` and `stringifyParams` are the deprecated names.

## Which route wins

Static before param before splat, whatever the order of the files (run):
`/subjects/new` opens `new.tsx`, not `$subjectId.tsx`. So a record whose id
is `new` cannot be opened: do not let users choose ids that are addresses.
Matching ignores case by default (run: `/About` opens `/about`).

## The same page with another record

From `/subjects/s1` to `/subjects/s2` the component stays mounted and
keeps its state (run): a half-filled form now belongs to another record.
Say what identifies the page:

```ts
remountDeps: ({ params }) => params,
```

With it the state starts again for each record (run). The alternative is
`key={subjectId}` on the part that has state. Add it to every page with a
param and local state.

## Mistakes agents make

1. `params.subjectId!` or `as string`: with `Route.useParams()` the type is
   `string` already. A cast means the wrong `from`.
2. `Number(params.id)` in the component, with `NaN` sent to the API.
3. ``to={`/subjects/${id}`}``: not checked and not encoded.
4. An Effect that resets state when the param changes, in place of
   `remountDeps`.
