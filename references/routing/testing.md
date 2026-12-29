# Testing routes

Read this when a route, a guard, a search schema or a link needs a test.
Checked against TanStack Router 1.172.1, Vitest 5.1.2,
`vitest-browser-react` 2.3.0 and Playwright 1.66.1.

## Contents

- Which check for which statement
- The router in a test
- Why not in Node
- The network
- What to test in a browser
- The compiler as a test
- Mistakes agents make

## Which check for which statement

| Statement | Check | Template |
| --- | --- | --- |
| This link exists, with these params | The type check, `@ts-expect-error` for the wrong ones | `src/routes.test-d.ts` |
| Every address opens the page | A law over the search schema, Node | `src/subject-search.test.ts` |
| No redirect target leaves the app | A law, Node | `src/safe-redirect.test.ts` |
| This address ends there and sends these requests | The router without rendering | `src/router.browser.test.tsx` |
| The user signs in and lands on the page; focus, title | The rendered app | `src/routes.browser.test.tsx` |
| The tree matches the files | `route-tree-check.ts` | |
| A reload works on the server | `fallback-check.ts` | |

## The router in a test

```ts
const queryClient = createTestQueryClient();
const router = createAppRouter(queryClient, createMemoryHistory({ initialEntries: ["/subjects?q=ad"] }));
await router.load();
expect(router.state.location.pathname).toBe("/subjects");
```

1. **Use the real tree through `createAppRouter`.** A small tree built for
   the test proves something about the small tree.
2. **A new router and a new query client per test.** Both remember: the
   session of one test signs in the next.
3. **`createMemoryHistory`.** The default history changes the address of
   the page the test runs in.
4. **Wait for the result, not for time:** `await router.load()` for the
   first address, `await router.navigate(...)` for the next,
   `expect.element(...)` on a rendered page.
5. **`router.load()` does not clean the address.** Defaults and unknown
   params disappear from it when the app is mounted. A link that is built
   before drops the defaults only (run). Test a default on a link, an unknown
   param on the rendered app.

To test one component that uses router hooks, render the app at the
address of its page. A mock of `useSearch` or `useParams` agrees with
whatever the test says.

## Why not in Node

The tests of the router run in the browser project, also those that render
nothing. In Node the router takes itself for a server: `load()` records a
redirect and does not follow it, and `navigate()` does nothing (run). The
option `isServer: false` changes that and then fails, because `window` does
not exist (run). The files are named `*.browser.test.tsx`, so the browser
project of the topic `vitest` takes them.

## The network

Stub `fetch`, not the loader or the queries: `src/test/fake-api.ts`. It
returns the list of requests, and that list is the best check of a guard:

```ts
expect(requests).toEqual(["GET /api/session"]);
```

A guard in the wrong place still ends on the sign-in page. Only the list
shows that the private request was sent before. Let the fake answer 401
without a session, as the server does.

## What to test in a browser

1. A deep link while signed out, sign in, and the page of the link with its
   search params.
2. Sign out on a private page.
3. Focus on the heading after a change of the path, focus unchanged after a
   change of the search params.
4. Back after a filter: the list and the field.
5. An unknown address, also below an existing page: `/subjects/s1/typo`.
6. A failed load, then "Try again", with a server that works again.

To try 1, 2, 5 or 6 by hand in the running app, with `at`, `asked` and `notAsked` for the
address and the requests: [../methodology/page-check.md](../methodology/page-check.md). It has
no step for Back and does not see the focus.

Not worth a test: that each link in the menu works. The compiler has
checked it.

## The compiler as a test

`routes.test-d.ts` has one line per mistake, under `@ts-expect-error`. It
also states that the router is registered: without that, all wrong links
compile and every `@ts-expect-error` becomes an error. No runner executes
the file; `bun run typecheck` reads it.

## Mistakes agents make

1. `vi.mock("@tanstack/react-router")`.
2. A guard tested by calling `Route.options.beforeLoad` with a made-up
   context. The place in the tree is what matters.
3. `await new Promise((done) => setTimeout(done, 500))` after a navigation.
4. A test client with the retries of the app: a test of a failure then
   waits for them.
