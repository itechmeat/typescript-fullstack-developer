# Social sign-on and account linking

Read this when adding "Sign in with ...", or when one person arrives by two
ways. Run on Better Auth 1.7.32 with a provider of our own in a test, unless
a line says "read".

## Contents

- Adding a provider
- What a provider proves
- Linking
- Tokens of the provider
- Several accounts in the settings
- Errors

## Adding a provider

```ts
socialProviders: {
  google: { clientId: config.googleClientId, clientSecret: config.googleClientSecret },
},
```

1. Register the redirect address at the provider exactly:
   `<AUTH_URL>/api/auth/callback/<provider>` (checked for Google). One
   registration per environment, each with its own secret.
2. The page calls `authClient.signIn.social({ provider, callbackURL })`. The
   library sends `state`, binds it to a cookie of five minutes, and adds a PKCE
   challenge for some providers (checked: Google and GitHub yes, Facebook,
   LinkedIn, Discord and Slack no). Do not build the address of the provider by
   hand.
3. `callbackURL` accepts a path or a trusted origin; a foreign one gives 403
   (checked). A value from the address of the page goes through the check of
   the topic `routing` first.
4. The callback is a page load, not a request of the router. Exclude
   `/api/` from the navigation fallback of a service worker, or an
   installed app answers the callback with its own shell.
5. Ask for the smallest scope: who the user is. More is asked for when a
   feature needs it.

## What a provider proves

It says "this is account 4711 of mine", and perhaps an address with a mark
whether it was verified.

**The key of a person is the provider and its account id.** An address can
be given up and taken by somebody else, and some providers pass on an
address that the user typed. Never look a user up by the address of a
provider in code of your own.

## Linking

A person has an account with a password and now comes with a social one of
the same address. Is it the same person?

| Address verified at the provider | Address verified here | Result by default (checked) |
| --- | --- | --- |
| yes | yes | Linked, one user |
| no | yes | Refused |
| yes | no | Refused |

Both sides are needed. Without the first, an attacker opens an account at
the provider with the victim's address and gets in. Without the second, an
attacker signs up here with the victim's address first and waits: when the
victim arrives by the provider, both share one account, and the attacker
knows its password.

1. **Leave the default.** It is the right row in each case.
2. **Never set `trustedProviders`.** It links also when the provider did not
   verify the address (checked).
3. **Never turn `requireLocalEmailVerified` off.** It is the second column.
4. For high risk `disableImplicitLinking: true` refuses all of it; the user
   signs in the old way and links in the settings, which works (checked).
5. A provider for companies, where an administrator writes the addresses,
   does not prove them (read). Let users link it from inside.

The refusal needs a sentence: "There is an account with this address. Sign
in with your password, then add the provider in the settings." It reveals
the account to somebody who controls that address at a provider; that is
accepted here, because otherwise the owner is stuck. An address that the
provider has not verified is refused in the settings too
(`unable_to_link_account`): the user verifies it at the provider first.

## Tokens of the provider

The library stores the access and refresh tokens in the table `account`, by
default as readable text (checked). `account.encryptOAuthTokens: true`
encrypts them. Do not send them to the page. A call to the provider is made
by the server.

If the application only signs people in, it needs none of them later.

## Several accounts in the settings

1. Show the linked accounts, let the user add with `linkSocial` and remove.
2. Never remove the last way in. The library refuses to unlink the only
   account by default (read); a passkey is not counted there, so check it in
   the page and in a test when you change it.
3. Linking is a dangerous step: a fresh session, and a mail to the user. The
   library accepts a session of any age (checked): refuse an old one for
   `/link-social` in `hooks.before`.

## Errors

| Symptom | Cause | Fix |
| --- | --- | --- |
| `redirect_uri_mismatch` at the provider | The registered address differs in scheme, host, port or path | Copy it from the request |
| `account not linked` | One row of the table above | Do not trust the provider; tell the user what to do |
| `state_mismatch` on `/api/auth/error` | The cookie of the start is missing: another browser, more than five minutes, or a start on another host | Start again from the page; check `AUTH_URL` |
| Works in a tab, fails in the installed app | The service worker answered the callback | Exclude `/api/` in the worker |
