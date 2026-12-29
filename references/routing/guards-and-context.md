# Guards, the session and route context

Read this when a page is only for signed-in users or for a role, when
building the sign-in page, or when a loader needs something from outside.
Checked against TanStack Router 1.172.1 and TanStack Query 5.109.0. The
session itself, sign-in, sign-out and forged requests belong to the topic
`auth` ([../auth/overview.md](../auth/overview.md)); its files replace the
session and the sign-in page of this topic
([../auth/react-client.md](../auth/react-client.md)).

## Contents

- The guard
- What a guard is not
- The session is a query
- Back to the wanted page
- After sign-in and sign-out
- A session that ends while the app is open
- Roles
- Route context
- Mistakes agents make

## The guard

One pathless layout, `src/routes/_authenticated/route.tsx`, and every
private page is a file in that folder:

```ts
beforeLoad: async ({ context, location }) => {
  const { user } = await context.queryClient.query(sessionOptions);
  if (user === null) throw redirect({ to: "/sign-in", search: { redirect: location.href } });
  return { user };
},
```

1. **`beforeLoad`, not a component.** It runs before the loaders of all
   children: no private request is sent (run). A check in a component runs
   after the loaders and paints the private page first.
2. **`throw`.** `redirect({ ... });` as a statement builds a value and
   drops it: the page opens (run). Returning it works too; use one form.
3. **Take `location` from the arguments.** The state of the router still
   has the page the user comes from.
4. **Return the user.** Children get `context.user` with a type that is not
   nullable, and no page checks again.
5. **By folder, not by list.** An array of private paths forgets the next
   page. A new file in the folder is private from the start.

## What a guard is not

The guard decides what the app shows. Everybody can read the bundle and
call the API. Each endpoint checks the session and the right by itself, and
the tests of the API prove it. A task that asks for "protection" with a
guard alone is not done.

## The session is a query

`templates/routing/src/session.ts` reads the session through the query
cache.

1. Guards run on every navigation and every preload. The cache answers
   them, and the server is asked once per `staleTime`.
2. "Signed out" is an answer with status 200 and `user: null`. As a 401 it
   would be an error: retried, and shown as a failure.
3. A failed request is not remembered as "signed out". The guard throws,
   and the error page offers a retry.
4. No copy in `localStorage` or in a React context. The copy says "signed
   in" after the session has ended.

5. **Another user than before removes the private answers.** The query compares
   the new answer with the last one before the page can see it, and calls
   `forgetPrivate` of the topic `react`. A session can change without a
   sign-out here: in another tab, or after it expired.

## Back to the wanted page

The guard writes the wanted address into `?redirect=`. That value comes
back from the address bar, so anybody can write it: a link to your real
sign-in page can end on a copy of it elsewhere.

1. Check it **inside the search schema** of the sign-in page. No code can
   then read the raw value.
2. Check it with a URL parser: `templates/routing/src/safe-redirect.ts`.
   `startsWith("/") && !startsWith("//")` lets `/\evil.example` through,
   and browsers read that as another host. `/.//evil.example` is turned
   into `//evil.example` by the parser itself. The law in
   `safe-redirect.test.ts` finds both.
3. Go there with `redirect({ href })` or `navigate({ href })`, which add
   the base path. `router.history.push(target)` does not (run).

## After sign-in and sign-out

1. **Sign in:** write the new session into the cache, then
   `await router.invalidate()`. The `beforeLoad` of the sign-in page runs
   again, sees the user and redirects. The same code handles a signed-in
   user who opens `/sign-in`.
2. **Sign out:** tell the server, and only when it has answered
   `forgetAnswers(queryClient)` of `session.ts` and `router.invalidate()`.
   Without the first the next user of the browser sees the records of the
   last one. `signOut` returns `"ended"`, `"not-ended"` or `"unknown"`: without
   an answer nobody knows whether the session has ended. For the last two the
   layout of the template stays and says which one it is
   ([../auth/pwa-and-shared-devices.md](../auth/pwa-and-shared-devices.md)).
3. The sign-in page must not be inside the guarded folder. The guard would
   send it to itself.

## A session that ends while the app is open

The API then answers 401 to an ordinary request. Handle it once, in the
query cache, not in every loader:

```ts
const queryClient = new QueryClient({
  queryCache: new QueryCache({
    onError: (error) => {
      if (!(error instanceof HttpError) || error.status !== 401) return;
      forgetAnswers(queryClient);
      void router.invalidate();
    },
  }),
});
```

The guard runs again and keeps the address: after signing in the user is
back where the session ended (run). `forgetAnswers` is in both `session.ts`,
the one here and the one of the topic `auth`. It drops the records on the
way, because another person may sign in next. Mutations have their own cache;
pass the same handler to `mutationCache`.

## Roles

A second pathless layout inside the first, `_authenticated/_admin/route.tsx`:

```ts
beforeLoad: ({ context }) => {
  if (context.user.role !== "admin") throw notFound();
},
```

Not a redirect to the sign-in page: the user is signed in, and signing in
again changes nothing. `notFound()` also does not tell that the page
exists. Hide the link to it by the same field of the user.

## Route context

1. The type is given once, `createRootRouteWithContext<RouterContext>()({ ... })`,
   with two calls. The values are given to `createRouter`.
2. Put dependencies there: the query client, an API client. Loaders and
   guards are not components and cannot call hooks.
3. What `beforeLoad` returns is added for its children only, and typed.
4. No server data in it. It is computed on navigation, and a mutation does
   not change it.
5. Components read `Route.useRouteContext({ select: ({ user }) => user })`.
   With `defaultStructuralSharing: true` a `select` that returns something with
   methods, such as the query client, does not compile. Add
   `structuralSharing: false` to that call, or read the whole context (run).

## Mistakes agents make

1. `useEffect(() => { if (!user) navigate({ to: "/sign-in" }) })`.
2. A `RequireAuth` component around pages.
3. `catch` around a guard that swallows the redirect. Throw it again when
   `isRedirect(error)`.
4. A redirect to a fixed start page after sign-in: the link from the mail
   is lost.
5. Saying a page is secure because it has a guard.
6. Looking only at where a guard ends. `at` and `notAsked` of one command show in the running app
   that no private request went out before: [../methodology/page-check.md](../methodology/page-check.md).
