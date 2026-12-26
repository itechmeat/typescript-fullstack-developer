# Loading, failure and "not found"

Read this when a page is slow, fails or does not exist. Checked against
TanStack Router 1.172.1 and TanStack Query 5.108.10. The components are in
`templates/routing/src/route-states.tsx`, set once as defaults of the
router.

## Contents

- Which component shows
- Loading
- Failure
- Not found
- An address nobody knows
- Mistakes agents make

## Which component shows

A route without its own component takes the default of the router, and it
stands in the place of the page: the layout around it stays (run).

| Happens | Shows |
| --- | --- |
| Loader takes longer than one second | `pendingComponent` |
| Loader, `beforeLoad`, schema or component throws | `errorComponent` |
| `notFound()` from the loader or `beforeLoad` | `notFoundComponent` |
| No route matches | `defaultNotFoundComponent`, with `notFoundMode: "root"` |

Throw `notFound()` in the loader, not in a component. There only a route or root
that sets `notFoundComponent` itself catches it: with `defaultNotFoundComponent`
alone the error page of the router replaces the whole app (run).

Write one of them for a single route only when it can say more: "Subject
not found, all subjects" instead of "Page not found".

## Loading

1. **The old page stays for one second** (`defaultPendingMs: 1000`), then
   the pending component shows for at least half a second
   (`defaultPendingMinMs: 500`, both run). Most pages never show it. Do not
   set the first to 0: every fast page then flashes.
2. During that second the address has changed already and the page has not.
   Show it in the frame, for a click that seems to do nothing:
   `useRouterState({ select: (state) => state.isLoading })` on a bar with
   an accessible name.
3. Say it as text in an `<output>`, whose role is `status`; a picture of a
   spinner says nothing. A region that enters the page with its text is often
   not announced (`references/react/accessibility.md`).
4. A region that loads later than the page has its own Suspense boundary
   (the topic `react`).

## Failure

```tsx
const router = useRouter();
const { reset } = useQueryErrorResetBoundary();
useEffect(() => { reset(); }, [reset]);
<button type="button" onClick={() => void router.invalidate()}>Try again</button>
```

1. **`router.invalidate()` runs the loader again.** The `reset` in the
   props of the error component only renders again: the loader is not
   called, and the same error is back (run).
2. **The query boundary needs its own reset**, or the component throws the
   cached error on its next render.
3. **Do not show `error.message`.** It is written for developers and may
   hold an address or a stack. Do not name a cause by the type: a lost
   connection and a defect in the code are both a `TypeError`.
4. A wrong search param comes as `SearchParamError` with `{ issues }` in
   `cause`, which is no `ZodError`; a wrong path param as `PathParamError`
   with the error that `parse` threw in `cause` (run).
5. Expected failures of a form are not for this page: they are returned as
   state and shown at the field.

## Not found

```ts
loader: async ({ context, params }) => {
  try {
    await context.queryClient.query(subjectOptions(context.user.id, params.subjectId));
  } catch (error) {
    if (error instanceof HttpError && error.status === 404) throw notFound();
    throw error;
  }
},
```

1. A missing record is no failure: a retry would not help, so it gets
   another page and no "Try again".
2. The retry rule of the query client must not repeat a 4xx, or the page
   waits for nothing (the topic `react`).
3. In `notFoundComponent`, `useLoaderData()` may be undefined. Use
   `useParams()`.
4. The status of the HTML stays 200. A client-rendered app cannot send a
   404 for a page of its own.

## An address nobody knows

By default (`notFoundMode: "fuzzy"`) the nearest matching route handles an
unknown address. Below a leaf this fails silently: with a
`notFoundComponent` on `/subjects/$subjectId` and no `<Outlet />` in it,
`/subjects/s1/typo` **shows the page of s1** (run). Nothing marks the wrong
address.

`notFoundMode: "root"` shows the "not found" page of the app for every
unknown address. The private layout around it is lost, which is a fair
price for one behaviour everywhere. `route-audit.ts` reports a route that
would hide an address.

`NotFoundRoute` and the option `notFoundRoute` are deprecated.

## Mistakes agents make

1. `if (isLoading) return <Spinner />` in a page whose loader has waited.
2. `if (!subject) return <p>Not found</p>`, with a 404 treated as data.
3. A `catch` in a loader that also swallows `redirect` and `notFound`: test
   with `isRedirect` and `isNotFound` and throw them again.
4. A catch-all route `$.tsx` only for the "not found" page.
5. An error page without a link away from it, and without a heading for
   the focus.
