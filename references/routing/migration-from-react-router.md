# Moving from React Router

Read this only when the task is to replace React Router. A project that
runs on it and has another task keeps it. The names on the left were read
from the exports of React Router 8.5.5; the right side is checked against
TanStack Router 1.172.1.

## Before the first line

1. **Ask whether the move is wanted.** It touches every page and every
   link. The gain is addresses, params and search params that the compiler
   checks, and search params as typed state.
2. **Write down the addresses.** All of them, with their params and search
   params. They are the contract: bookmarks and mails point at them. The
   list becomes the first test.
3. **Move everything in one branch.** Both routers want to own the history
   and the links, and a link of one without its own provider throws (run
   for both). Do not plan for months with both.

## Order of the work

```text
- [ ] 1. The list of addresses as a test, green on the old router
- [ ] 2. Loading data moved into queries, if it was in Effects (topic react)
- [ ] 3. Plugin, root route, router; empty route files for every address
- [ ] 4. Pages one by one: component, params, search schema, loader
- [ ] 5. Guards into beforeLoad of pathless layouts
- [ ] 6. Links; the compiler lists what is left
- [ ] 7. react-router removed from package.json
- [ ] 8. The list of addresses is green; route-audit.ts has no finding
```

Step 2 comes first because it can be shipped alone. Step 7 is the proof: a
remaining import is an error.

## What becomes what

| React Router | Here |
| --- | --- |
| `<Routes>`, `createBrowserRouter([...])` | Files in `src/routes` |
| `:id`, `*` | `$id`, `$` |
| `<Link to={"/subjects/" + id}>` | `<Link to="/subjects/$subjectId" params={{ subjectId: id }}>` |
| `<NavLink className={({ isActive }) => ...}>` | `<Link>` and `a[aria-current="page"]` |
| `<NavLink end>` | `activeOptions={{ exact: true, includeSearch: false }}` |
| `navigate("/x")`, `navigate(-1)` | `navigate({ to: "/x" })`, `router.history.back()` |
| `useParams()` | `Route.useParams()` |
| `useSearchParams()` | `validateSearch` and `Route.useSearch()` |
| `<Navigate>`, `RequireAuth` | `throw redirect()` in `beforeLoad` |
| `loader` with `useLoaderData()` | A loader that fills the query cache, and `useSuspenseQuery` |
| `action`, `<Form>`, `useFetcher` | A mutation and a form action (topic `react`) |
| `errorElement`, `useRouteError()` | `errorComponent` with the prop `error` |
| `path: "*"` | `defaultNotFoundComponent` and `notFoundMode: "root"` |
| `useNavigation().state` | `useRouterState({ select: (state) => state.isLoading })` |
| `<ScrollRestoration />` | `scrollRestoration: true` |
| `useBlocker()` | `useBlocker({ shouldBlockFn })` |
| `basename` | `basepath` |

## What changes in behaviour

1. **Search params are values, not text.** `?page=2` is the number 2. A
   string that looks like a number is written in quotes: `?q=%222024%22`.
   Old links without quotes still work with the coercion of
   [search-params.md](search-params.md).
2. **A list was `?tag=a&tag=b`.** That is still read. New links write JSON.
   When another system builds or reads these addresses, set `parseSearch`
   and `stringifySearch`.
3. **A link without `search` drops all search params**, as before. To keep
   them use the function form.
4. **The old page stays** while the new one loads, for up to one second. A
   page that showed its own spinner at once now seems slower; the frame can
   show that something is loading.
5. **Links preload.** Requests are sent on hover. Look for loaders that
   change something.

## Mistakes agents make

1. A wrapper that keeps `navigate("/x")` alive with a cast inside. The types
   were the reason for the move.
2. Every `useSearchParams` turned into `z.string().optional()`. Take the
   type from the use: a number, a closed set, a default.
3. New addresses "while we are at it". Keep them, or add a route that
   redirects from each old one.
