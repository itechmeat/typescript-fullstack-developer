# Auth: the order of the work and the vocabulary

The rules are in [overview.md](overview.md). This file is for a whole feature or
review of the topic, and for a word that is not clear. A small change does not need it.

## When this topic applies

It applies to an application of its own users: a React front end, an API
with Hono on Bun, a database, perhaps installed as a PWA. How a private
page is guarded in the router, how a table is migrated and how a service
worker caches belong to the topics `routing`, `database` and `pwa`. This
topic says what those parts must do about the user.

Two questions are kept apart in every file:

1. **Authentication:** who sends this request? One place answers it.
2. **Authorization:** may this user do this to this record? Every route
   asks it, and one policy answers it.

## Workflow

```text
- [ ] 1. Decide the layout: one origin, or two of one site (sessions.md, csrf-and-cors.md)
- [ ] 2. Copy templates/auth/server; set the SUBJECT parts of auth.ts and policy.ts
- [ ] 3. Generate the tables, then the migration (server-setup.md)
- [ ] 4. Write the policy and its laws before the routes (authorization.md)
- [ ] 5. Mount auth, session check, routes; every route names its action
- [ ] 6. Run auth-audit.ts over the root of the workspace, exit 0
- [ ] 7. Run auth-probe.ts on the app of the tests, exit 0
- [ ] 8. Copy templates/auth/web; the guard stays the one of the topic routing
- [ ] 9. Register the deletion of everything the browser stores for a user
- [ ] 10. Run the one journey: in, out and in again
```

For a change in a project that already has authentication, start at step 6:
the two scripts show what is missing.

Before the first release, answer each of these. The answers are spread over the
files of this topic:

```text
- [ ] How does a session prove the strength a dangerous action needs? (passkeys-and-two-factor.md, "Evidence about this session")
- [ ] Which events end other sessions, and who enforces it? (sessions.md, "Revocation")
- [ ] What does the page say when the sign-out failed or nobody knows? (sessions.md, "Revocation")
- [ ] What happens to private answers when the user changes, in every tab? (react-client.md, "When the user changes")
- [ ] What happens to stored writes of another user? (pwa-and-shared-devices.md, "Offline")
- [ ] Which mails may be lost? (passwords-and-recovery.md, "Mails")
- [ ] Which edits does the entry script need? (react-client.md, "Fitting it into the templates of the topic routing")
```

## Vocabulary

| Word | Meaning here |
| --- | --- |
| Session | A row in the database that says "this token is this user until then" |
| Session cookie | The cookie that carries the signed session token |
| Actor | The signed-in user with the memberships read for this request |
| Target | What the policy knows of a record: its organization and its author |
| Policy | The pure function that says yes or no |
| Tenant, organization | The customer whose records must stay apart from all others |
| Fresh session | One whose sign-in is not older than `freshAge` |
| Factor | One way to prove who you are: something known, held or inherent |
