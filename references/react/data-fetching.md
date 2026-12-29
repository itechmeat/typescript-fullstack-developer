# Data fetching with a client cache

Read this when a component needs data from the server, when data must be
created, changed or deleted, when a screen sends duplicate or racing
requests, or when reviewing a `fetch` in a component. Checked against
TanStack Query 5.109.0, React 19.3.1 and Zod 4.6.7. The full pattern is
`templates/react/fetch-json.ts`, `query-client.ts`, `subject-queries.ts`
and their tests.

## Contents

- The default and why
- The layers
- Query keys
- Reading data
- Changing data
- Defaults that surprise
- Testing the data layer
- When not to use the cache

## The default and why

Server data is read and changed through TanStack Query 5. The React docs
list a client-side cache (they name TanStack Query first) as the way to
fetch without a framework, because a fetch in an effect leaves each of
these problems to the component:

| Problem | `fetch` in `useEffect` | Query cache |
| --- | --- | --- |
| A slow old answer overwrites a new one | Needs a cleanup flag or abort in every effect | Each key has its own entry; with `useQuery` the signal aborts stale requests; with `useSuspenseQuery` they run to their end (run) |
| Two components need the same data | Two requests | One request, both read the entry |
| Coming back to a screen | Loading again from nothing | Cached data at once, refetched in the background |
| StrictMode in development | Two requests per mount | Deduplicated |
| Loading, error, retry, refetch on focus or reconnect | Written by hand, differently each time | Built in, configured once |
| Suspense and error boundaries | Not reachable; an effect never suspends | `useSuspenseQuery` suspends and throws to the boundary |
| Updating lists after a change | Manual refetch or state surgery | `invalidateQueries` by key prefix |

A store library or a context is not a cache for server data: it gives
none of these and makes a second copy to keep in sync.

## The layers

1. **`fetchJson`** (one per app): turns HTTP into checked data. A non-2xx
   answer throws `HttpError` (`fetch` resolves on 404 and 500), the body
   is parsed by a Zod schema before it has a type, and the query's
   `signal` is passed on. See `templates/react/fetch-json.ts`.
2. **One query module per resource**: the key factory, `queryOptions` for
   each read, the mutation hooks. Components import from here and never
   build a key or call `fetch`. See `templates/react/subject-queries.ts`.
3. **Components** call `useSuspenseQuery(subjectListOptions(userId, filter))` and
   render `data`, which is never undefined.
4. **One `QueryClient`** for the page, created outside any component in
   the app root. A client created in a component is lost when the first
   render suspends. See `templates/react/app-root.tsx`. **This holds in the
   browser only.** With server rendering create a new client for each request: a
   client of the module lives as long as the process, and answers one user with the
   data of another (run).

## Query keys

1. **A key is an array from general to specific:** `[...all, "list",
   { filter }]` and `[...all, "detail", id]` under one `all` for the
   resource. Invalidating a prefix reaches every entry under it.
2. **Every input of the query function is in the key.** A filter, a page,
   a locale or a user id that is read by the function but missing from
   the key serves the cached answer of another input.
3. **Keys come from one factory** per resource; an inline `queryKey: [...]`
   in a component drifts from the one used to invalidate.
   `scripts/react/react-scan.ts` reports inline keys in components.
4. **The key of a private answer starts with the user:**
   `privateKey(userId, "subjects")` of `templates/react/private-queries.ts`
   gives `["private", userId, "subjects"]`. What a server returns depends on the
   session, and the session is an input like a filter. Without it the list of
   one user is the cached answer for the next, for as long as `gcTime`.
   `forgetPrivate(queryClient)` removes all of them when the user changes; the
   topic `auth` says when that is.
5. **`queryOptions` keeps key and function together** and types
   `getQueryData` and `setQueryData` from the same object.

## Reading data

1. **Default: `useSuspenseQuery`** inside a region with a Suspense and an
   error boundary (see [async-rendering.md](async-rendering.md)). The
   component has no loading or error branches.
2. **`useQuery`** when the component must render something useful without
   the data (a field that loads suggestions), or when a query is
   optional: `enabled` exists only on `useQuery`.
3. **Several queries in one region start together:** `useSuspenseQueries`
   or `usePrefetchQuery` in the parent. In a loader or a handler it is
   `queryClient.query(options)`; `prefetchQuery`, `fetchQuery` and
   `ensureQueryData` are deprecated since 5.104 or earlier. `query` rejects where
   `prefetchQuery` did not: a prefetch that nobody awaits is
   `void queryClient.query(options).catch(noop)`, with `noop` of the library.
   Two `useSuspenseQuery` calls in one component start one after another; in
   sibling components they do not.
4. **Dependent queries** (the second needs an id from the first) are a
   waterfall by nature; ask whether the API can return both, before
   accepting it.
5. **Do not copy query data into state.** Read it where needed; the cache
   deduplicates. To derive, compute in render or use the `select` option.
6. **The search input stays urgent**; pass a deferred value to the query
   (see `templates/react/SubjectList.tsx`).

## Changing data

1. **Writes go through `useMutation`**, defined next to the queries of the
   resource.
2. **After success, invalidate what changed and return that promise** from
   `onSuccess`, so the mutation stays pending until the attempt to refetch
   has ended. That is all it says (run on 5.109.0): the promise also resolves
   when the refetch failed, with the old data still in the cache and the error on the
   query, and a query that no component uses is only marked as stale. The write
   has succeeded either way. Where the next step needs fresh data, ask for
   it with `queryClient.query({ ...options, staleTime: 0 })` after the write and
   show its failure as "saved, the list could not be loaded", not as a failed
   save. **Call `cancelQueries` with the same key first.** While the first load
   of a list is under way, `invalidateQueries` keeps that request, and the
   list ends without the new record (run on 5.109.0). Put the returned record into its detail entry with
   `setQueryData` when the server returns it.
3. **In a form**, call `mutateAsync` from the action and turn expected
   failures into returned state (see
   [events-and-forms.md](events-and-forms.md)).
4. **Optimistic updates** only where the delay is felt (toggles, reorder):
   with `useOptimistic` in the component, or the cache update and
   rollback of the mutation's `onMutate` and `onError`. Always invalidate
   at the end so the server's version wins.

## Defaults that surprise

From the TanStack Query 5 documentation of important defaults, and set in
`templates/react/query-client.ts`:

| Default | Effect | The template |
| --- | --- | --- |
| `staleTime: 0` | Every mount, window focus and reconnect refetches | 30 seconds; set per query where data changes faster or slower |
| `retry: 3` with backoff | A 404 or a schema failure waits seconds before showing | One retry, only for network errors and 5xx |
| `gcTime` 5 minutes | Unused entries stay that long | Kept |
| Structural sharing | Unchanged data keeps its identity | Kept; it keeps effects and memoization quiet |

`staleTime: Infinity` still allows manual invalidation; `"static"` blocks
even that. Use `"static"` only for data fixed for the life of the page.

## Testing the data layer

1. Test query options against a stubbed `fetch` with a real test client
   (`createTestQueryClient`: no retries, fresh cache): the right URL, the
   parsed value under the right key, an error status as `HttpError`, a
   wrong body refused. See `templates/react/subject-queries.test.ts`.
   Take the body of the stub from the documentation or from a real answer. A stub
   written from your own schema agrees with it, also when both are wrong: a list that
   comes as `{ "subjects": [...] }` and a schema of a bare array.
2. In component tests stub `fetch`, not the query hook, so schema,
   Suspense and the boundary run as in the app (see
   [testing.md](testing.md)).

## When not to use the cache

1. Data that is not server state (a draft, an open panel): `useState`.
2. A stream of events (a socket): a subscription in an effect or
   `useSyncExternalStore`; write into the cache with `setQueryData` when
   the stream updates a resource that queries also read.
3. A one-off fire-and-forget call with no result shown (an analytics
   beacon): call it in the event handler.

When the page must search and join a large set of records without a request, or
change it at once and send later, TanStack DB is the layer to look at, beside
TanStack Query. It is a release candidate (1.0.0-rc.1.10; read, not
run), so it is no default.
