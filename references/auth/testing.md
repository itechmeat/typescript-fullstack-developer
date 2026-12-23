# Testing authentication

Read this when writing a test that needs a signed-in user, when testing
sign-in itself, or when a test of a private route is green and should not
be. Run with Better Auth 1.7.32, Bun 1.5.0, Vitest 5.1.2 and Playwright
1.66.1. Which kind of evidence comes first is the subject of the topic
`methodology`; the runner of the front end belongs to `vitest`.

## Contents

- Test the configuration of production
- The fixture
- A signed-in user
- What to test about sign-in
- Refusals over HTTP
- The audit and the probe
- The front end
- The one journey
- Mistakes agents make

## Test the configuration of production

A green test says something only about the configuration it ran. Two traps,
both checked:

1. `bun test` sets `NODE_ENV=test`. Better Auth then switches its check of
   the origin and of redirect addresses **off**, unless
   `disableOriginCheck: false` is written out. The suite is green, and
   nobody has seen the check work.
2. The rate limit is on by default in production only. A test sees it when
   `createAuth` sets `rateLimit.enabled: true`.

So the tests call the same `createAuth` as production, with other settings
and never with another configuration.

## The fixture

`createAuthFixture()` gives the real application on a database in memory
with the real migrations.

| Replaced | By | Because |
| --- | --- | --- |
| Mail service | A list | It is not ours; the test reads the links from it |
| Breach check | Off | It needs the network |
| Address of the client | One per fixture | The limiter counts in the memory of the process, across tests |

Nothing else is replaced. A mocked `getSession` proves that the mock works.

## A signed-in user

```ts
const ada = await fixture.userIn({ [organization]: "admin" });
const response = await fixture.app.request(path, { headers: ada.headers });
```

1. It uses the plugin `testUtils` of the library, which writes a user and a
   session and returns the signed cookie. No password is hashed, so a test
   can afford many users.
2. That plugin can sign in as anybody. It lives in a second instance that
   only the fixture creates. In `auth.ts` it is a back door; the audit
   reports it.
3. Use it in each test about something else. Tests of the sign-in go through
   the endpoints.

## What to test about sign-in

`auth.test.ts` states what the configuration must do. It was seen to fail
with each of these options removed:

| Statement | Fails without |
| --- | --- |
| A session exists only between sign-in and sign-out; an old cookie is worth nothing | `requireEmailVerification` |
| The cookie has each flag and the prefix | `useSecureCookies: false` |
| The stored password is argon2id | `password` |
| Sign-up does not tell that an address is taken | `requireEmailVerification`, the mail in `onExistingUserSignUp` |
| A reset ends every session and works once | `revokeSessionsOnPasswordReset` |
| Another site is refused, also as a redirect | `disableOriginCheck: false` |
| Guessing ends in 429, whatever header the client sends | `rateLimit.enabled` |
| An extended session reaches the browser | Passing on `Set-Cookie` |

`session-guards.test.ts` does the same for what the server enforces around the
library, each with a sign-in through the endpoints (`authenticators.ts` computes
the codes and is a passkey in software). It was seen to fail with the hook
removed, with the enrolment counted as evidence, with user verification
`preferred`, with a client that may write `assurance`, and with the check of the expected
user removed. The failure of the session store is injected: a trigger in the
database refuses the deletion.

Do not test the library: that a right password signs in is its work. Test
what you decided.

## Refusals over HTTP

The laws of the policy are pure and fast. That each route asks the policy is
shown over HTTP: each request, each user, each record, compared with `can`
([authorization.md](authorization.md)). A new route is a new row.

## The audit and the probe

```sh
bun <skill>/scripts/auth/auth-audit.ts --root .
bun <skill>/scripts/auth/auth-probe.ts src/test/probe-app.ts \
  --origin https://app.test --user "probe@app.test:correct horse battery" \
  --public "GET /api/session"
```

1. The audit reads the sources. Run it at the root of the workspace, so that
   it sees the policy and its test in different packages.
2. The probe asks every route of the app without a session. A route that is
   public by intention is named with `--public`, and that list is what a
   reviewer reads. `UNCHECKED` is a route the probe could not ask: test it by hand.
3. The probe refuses a run that established nothing: only public routes and no
   `--user`, or a limit that answered before a check. An error of the server is
   never a right answer.
4. Never give the probe an app on real data. A route without protection is
   found by its handler running.

## The front end

The API is replaced at `fetch`. What is tested: the words for each result,
the second factor before the application opens, a sign-out that failed, the
deletion of the stored data, the guard. The tests of the web templates show
each.

## The one journey

`e2e/sign-in.journey.ts`: the built front end, the real API, a browser. A
user opens a private page, signs in, reloads, adds a passkey, signs out and
comes back with the passkey.

It is the only end-to-end test of this topic, because only a browser can
show that it accepts the cookie, returns it, hides it from scripts, and that
the domain of the passkeys fits. It was seen to fail with a wrong `rpID`.

1. The passkey device is the virtual authenticator of Chromium, set up over
   its developer tools protocol.
2. It confirms by itself, also the offer in the email field, and would sign in
   before the button is pressed (checked). The journey switches that offer off in
   its browser. Turning the presence of the device off and on instead is a race.
3. Page and API share one origin, as in production.
4. The file name does not end in `.test.ts`, so a plain `bun test` starts no
   browser. `bun run test:journey` does.

Do not test the pages of a real provider: they change, and they block
robots. Test your side: the start with its address, and the rows of the
linking table ([social-and-linking.md](social-and-linking.md)).

## Mistakes agents make

1. `if (process.env.NODE_ENV === "test") return next()` in the session
   check. One wrong variable opens production.
2. A header like `X-Test-User` that the server believes.
3. Only tests of what is allowed.
4. One user in the whole suite. Holes between users need two, and holes
   between customers a user who belongs to both.
