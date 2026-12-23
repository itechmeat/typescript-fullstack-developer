# Mistakes agents make with authentication

Read this when reviewing code that signs users in or decides what they may
do, and before calling such work done.

## Mistakes agents make

1. Writing the session token or a JWT into `localStorage`, because the
   example was for a mobile client.
2. Reading the role from the session, the token or the request body. It is
   as old as the sign-in, or it is whatever the caller wrote.
3. Checking `user.role === "admin"` and forgetting whose record it is. An
   admin of one customer then edits the records of all.
4. Calling `auth.api.signInEmail` in a route of their own: no limit on
   guessing, no origin check.
5. Setting `disableOriginCheck: true` or adding `"*"` to `trustedOrigins`
   because one request got 403. The missing origin belongs in the list.
6. Trusting green tests: `bun test` sets `NODE_ENV=test`, and Better Auth
   then switches its origin check off (checked).
7. Answering "this address is already registered" on the sign-up page.
8. Hiding a button and calling it a permission.
9. Leaving the data of the last user in the query cache, IndexedDB or the
   cache of the service worker after sign-out.
10. Using the old command `@better-auth/cli`. It stopped at 1.4; the
    command is the package `auth`.
