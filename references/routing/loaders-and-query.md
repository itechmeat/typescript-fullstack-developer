# Loaders and the query cache

Read this when a page needs server data, when a page loads twice or shows
old data, or when a form saves and goes to another page. Checked against
TanStack Router 1.172.1 and TanStack Query 5.108.10. Keys, options and
mutations belong to the topic `react`.

## Contents

- Who owns what
- The loader
- Which values a loader depends on
- Order of the work
- Preloading
- Data that is not needed at once
- Save, then navigate
- Mistakes agents make

## Who owns what

| Part | Does | Does not |
| --- | --- | --- |
| Loader | Starts the request before the component exists | Keep or return server data |
| Query cache | Owns the data, knows what is fresh | Know about pages |
| Component | Reads with `useSuspenseQuery` and the same options | Start the first request |

Why a loader at all: without one the request starts when the component
renders, after its code has loaded, and two suspense queries in one
component run one after the other (run: the second started when the first
had ended).

Why not `useLoaderData` for server data: a mutation invalidates the query
cache and nothing else. A page that shows loader data stays old after a
save.

## The loader

```ts
loaderDeps: ({ search: { q } }) => ({ q }),
loader: async ({ context, deps }) => {
  await context.queryClient.query(subjectListOptions(context.user.id, deps.q));
},
```

1. **`queryClient.query()` replaces `ensureQueryData`, `fetchQuery` and
   `prefetchQuery`**, which are deprecated since 5.104 or earlier. The type-aware rule
   `typescript/no-deprecated` reports the old names.
2. **The options as they are.** The `staleTime` of the query and an
   invalidation decide whether the loader asks the server. Do not add
   `staleTime: "static"` to open the page sooner: it takes an answer that a
   mutation has just invalidated, so the page opens with the old name.
3. **`await`, and return nothing.** Awaiting makes a failure reach the
   error component of the route and keeps the old page until the new one
   is ready.
4. **Several requests start together:**
   `await Promise.all([queryA, queryB])`.
5. **The client comes from `context`**, never from an import: tests give
   each router its own.
6. Return a value only for what no component reads from the cache, such as
   the title of a record for `head`.

What the navigation waits for (run):

| In the caches | The page opens |
| --- | --- |
| A fresh answer in the query cache | At once |
| Nothing, or a stale answer, and the page was not open before | When the server has answered |
| A stale answer, and the page was open in the last 5 minutes | At once with the old data; loader and component get the new answer in the background |

The last row is the router: it keeps the matches of left pages and reloads
them in the background. `defaultStaleReloadMode: "blocking"` makes it wait
there too. A preload on hover hides most of the wait.

**The title follows the data.** `head` runs with the loader only, so a record
that changes while its page is open leaves the old title. The page of
`templates/routing/src/routes/_authenticated/subjects/$subjectId.tsx` compares
the title of the loader with the record and calls `router.invalidate()` for
its own route when they differ; the loader then answers from the cache.

## Which values a loader depends on

A loader does not receive `search`; it receives `deps`. Return only the
fields the request uses. With `({ search }) => search` a change of the tab
or the page runs the loader again and gives the page a new match. The
search param that is only used for showing (an order made in the browser)
is not in `deps`.

## Order of the work

For `/p/c`, as run:

```text
validateSearch and params of p and c
p.beforeLoad, then c.beforeLoad          one after the other
p.loader and c.loader                    together
components
```

1. A slow `beforeLoad` delays everything below it. Only what decides
   whether the page may open belongs there.
2. A child loader does not wait for its parent's loader. When it needs an
   answer of the parent, call the same query in both: the cache sends one
   request. (`await parentMatchPromise` waits, but gives only what the parent
   returned.)
3. `beforeLoad` runs on every navigation, also when only a search param
   changed, and on every preload.

## Preloading

`defaultPreload: "intent"` runs `beforeLoad` and the loader after a link
was hovered or focused for 50 ms, or touched. With
`defaultPreloadStaleTime: 0` the click asks the query cache again, and the
cache decides whether a request is needed.

1. **A preload must change nothing.** A loader that marks a message as read
   does it for a mouse that only passed by.
2. A route with `preload: false` still runs its `beforeLoad` on a preload
   (run). The argument `preload` tells the two apart, for work such as an
   analytics event.
3. A long list of links to costly pages: `preload={false}` on those links.

## Data that is not needed at once

Await what the first view shows. Start the rest without waiting, and read
it below its own Suspense boundary:

```ts
loader: async ({ context, params }) => {
  const { queryClient, user } = context;
  void queryClient.query(commentsOptions(user.id, params.subjectId)).catch(noop);
  await queryClient.query(subjectOptions(user.id, params.subjectId));
},
```

`noop` comes from `@tanstack/react-query`. Without `catch` a failed request
is an unhandled rejection; with it the component still sees the error when
it reads the query.

## Save, then navigate

1. `await mutation.mutateAsync(input)`. Its `onSuccess` invalidates the
   lists.
2. `await navigate({ to: "/subjects/$subjectId", params: { subjectId: created.id } })`.
3. Both in the form action, so the button stays pending until the new page
   is there. Not in an Effect that watches `isSuccess`.
4. After a delete use `replace: true`: Back must not open the deleted
   record. Remove its detail entry from the cache after the navigation, not
   before, or the page that is still open asks for it once more.

`router.invalidate()` is for what the query cache does not know: the
session behind a guard, a retry after a failed loader, or the title of an
open page. After an ordinary mutation it is not needed.

## Mistakes agents make

1. `fetch` in a loader, with the result returned: a second cache.
2. A loader and a component with different options, so with different keys:
   two requests, and the loader was for nothing. Use one options function.
3. `useQuery` with a spinner below a loader that has already waited.
4. Hooks in a loader. It is a plain function; take values from `context`.
5. Setting the `staleTime` of a route next to the one of the query. The
   route keeps its default, 0, and the query decides.
