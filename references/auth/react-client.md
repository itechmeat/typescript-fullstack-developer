# The React front end

Read this when building sign-in pages, the session of a React application,
a guard, or a control that depends on rights. The templates were run with
better-auth 1.7.32, TanStack Query 5.108.10, TanStack Router 1.172.1 and
React 19.3.1 in a browser.

## Contents

- What the page knows
- The client
- The session is one query
- The guard
- The sign-in form
- Sign-out
- When the user changes
- Sessions that end
- Fitting it into the templates of the topic routing
- Mistakes agents make

## What the page knows

The page knows a name to show and what to offer. It does not know a token,
and it decides nothing. Each answer of the API can be 401 or 403, whatever
the page believed.

## The client

`auth-client.ts` calls `createAuthClient` of `better-auth/react`.

1. No `baseURL`: the API is on the origin of the page
   ([csrf-and-cors.md](csrf-and-cors.md)).
2. Each plugin of the server with endpoints for the page has its client
   part in `plugins`: `passkeyClient()`, `twoFactorClient()`. A missing one
   is a type error at the call.
3. Its functions return `{ data, error }` for every answer of the server.
   Check `error` before `data`. Without an answer (offline) they reject
   (checked): catch that too, or the page falls to its error boundary.
4. The client keeps the `fetch` it finds when the module is loaded. A test
   that replaces `fetch` later is not seen (checked), so the template passes
   a `customFetchImpl` that looks it up at each call.

## The session is one query

`sessionOptions` in `session.ts` asks `/api/session` and parses the answer
with a schema. Everything that wants to know the user reads this query: the
guard, the header, `useCan`.

Do not add `authClient.useSession()` next to it. It is a second copy with
its own time of refresh, and after a sign-out one of the two is wrong for a
moment. It also asks the endpoint that returns the token
([sessions.md](sessions.md)).

Signed out is `{ user: null }` with 200. A 401 there would be reported as a
failure of the application on each first visit.

## The guard

The topic `routing` owns it: `beforeLoad` of the pathless layout
`_authenticated` reads `sessionOptions` and throws a redirect. Nothing of it
changes here. A page for some roles calls `requirePermission` below it.

After a sign-in the query is invalidated and awaited before the page moves
on. Otherwise the guard still reads "nobody" and sends the user back to the
sign-in page.

## The sign-in form

`SignInForm.tsx`. What it holds, and what goes wrong without it:

| Rule | Without it |
| --- | --- |
| A real `<form>` with a submit button | Password managers do not offer to save |
| `autocomplete="username webauthn"`, `"current-password"`, `"one-time-code"`; `"new-password"` on sign-up and reset | The manager fills the wrong field or none |
| Both fields on one page | Managers fill half of it |
| Pasting works | Long passwords become short ones |
| One sentence for a wrong address and a wrong password | The page tells who has an account |
| The email stays, the password goes after a refusal | Everything is typed again |
| The result is announced, and `twoFactorRedirect` opens the field for the code | The application opens without the second factor, and each request fails |

`signIn` returns a word, not an exception: `"wrong"`, `"not-verified"`,
`"second-factor"`, `"too-many"`, `"failed"` (also when no answer came). Each has
a sentence, in a record over the type, so a forgotten one does not compile.

The target after the sign-in comes from the address of the page and is
checked with the redirect check of the topic `routing`.

## Sign-out

`signOut` asks the server first and returns what is known: `"ended"`,
`"not-ended"` or `"unknown"` ([sessions.md](sessions.md), "Revocation"). No
script can delete an `HttpOnly` cookie. For the last two `SignOutButton` stays,
each with its own sentence. A page that shows "signed out" anyway leaves
the next person at the device in the account; one that says "you are still signed in"
after a lost answer claims what it does not know.

After `"ended"` it empties the query cache, runs every deletion registered
in `user-data.ts`, and tells the other tabs
([pwa-and-shared-devices.md](pwa-and-shared-devices.md)).

## When the user changes

Keys of private answers carry the user: `privateKey(userId, ...)` of the topic
`react`. That is the first layer: a component of the next user never finds them.
The second removes them: see "The way out nobody clicks" in
[pwa-and-shared-devices.md](pwa-and-shared-devices.md). Both need
`onIdentityChange` in the entry script. Without it this tab shows the last user
until its next navigation.

## Sessions that end

A session ends while a page is open: it was revoked, or it expired. The next
request gets 401. The topic `routing` has the place that catches it once, in
the caches of queries and mutations: set the session to signed out and let
the guard act. Do not catch it in each component, and do not retry a 401.

A form with typed text is worth keeping: store the draft under the id of the
user before the page moves on.

## Fitting it into the templates of the topic routing

1. Copy the files of `routing` and `react`, then those of `auth/web`.
   `src/session.ts` and `src/routes/sign-in.tsx` are replaced.
2. Import `policy.ts` from a package that the server shares. In a project
   without one, copy it into `src/` together with `policy.test.ts`, and
   import `expect` and `test` there from `vitest`, then format it: a policy without its laws
   is a finding of `auth-audit.ts`, and two copies can drift apart.
3. Run `bunx vite build` once, or start Vite: it writes the route tree anew. `bun run build`
   fails before that, because its type check needs the new tree.
4. Add the two entries of `oxlintrc.auth.json` to the lint configuration.
5. In `main.tsx`, after the router is created:

   ```ts
   onIdentityChange(queryClient, () => router.invalidate());
   ```

   Nothing fails without this line, so nobody notices that it is missing: other
   tabs go on showing the user who signed out here.
6. With the outbox of the topic `pwa`: `main.tsx` tells it who is signed in
   ([../pwa/offline-data.md](../pwa/offline-data.md), "Whose write it is").

The rest works with both sessions (run): the guard, the layout with its
sign-out, the fake API and the tests of the routes. The names they share
are `sessionOptions`, `signIn`, `signOut` and `forgetAnswers`. With other topics in
the project follow
[../architecture/merging-topics.md](../architecture/merging-topics.md).

## Mistakes agents make

1. A context provider with the user in `useState`, filled in an Effect: each
   private page appears for a moment for a stranger.
2. Reading a role on the page and leaving the check out of the API because
   "the button is hidden".
3. `if (session)` while the query is still loading, so a signed-in user sees
   the sign-in page for a moment. The guard waits in `beforeLoad`.
4. Showing `error.message` of the library to the user: it is English and
   written for developers.
