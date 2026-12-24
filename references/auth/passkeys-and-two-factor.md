# Passkeys and the second factor

Read this when adding passkeys, an authenticator app or backup codes, or
when deciding who must use a second factor. The flows were run with
`@better-auth/passkey` 1.7.32 in the Chromium of Playwright 1.66.1 with its
virtual authenticator. Advice marked "read" is from the guides of MDN and
web.dev and from NIST SP 800-63B-4.

## Contents

- Why a passkey first
- Configuration
- The domain is for ever
- Adding a passkey
- Signing in
- Losing a passkey
- The second factor
- Evidence about this session
- What the second factor does not cover
- Mistakes agents make

## Why a passkey first

A passkey is a key pair. The private key stays with the device or the
password manager of the user, the server stores the public one. So:

1. There is nothing to steal from the server and nothing to guess.
2. The browser offers it only on the domain it was made for. A copied
   sign-in page gets nothing. No code from an app or an SMS has this
   property.
3. With the check of a finger, a face or a PIN it is two factors in one
   step.

The password stays as the second way in, because not every device has a
passkey yet.

## Configuration

```ts
passkey({
  rpID: config.passkeyRpId,                 // the domain, without scheme and port
  rpName: APP_NAME,
  origin: [config.origin, ...config.trustedOrigins],
  authenticatorSelection: { residentKey: "required", userVerification: PASSKEY_USER_VERIFICATION },
})
```

1. `residentKey` is `"preferred"` by default (checked). `"required"` makes
   a passkey that the browser can offer without a user name. Without it
   the offer in the email field stays empty on some devices.
2. `PASSKEY_USER_VERIFICATION` is `"required"`: the device must check a
   finger, a face or a PIN. Then the passkey is two factors. The plugin asks for it
   and refuses an answer without that check (checked). With `"preferred"` a key that
   was only touched signs in as well, so a stolen key is enough, and a rule
   that counts passkeys as two factors is wrong. The price: old keys without a PIN are
   refused.

## The domain is for ever

A passkey is bound to `rpID`. After a change of the domain every passkey is
useless, and users learn it when they cannot sign in.

1. Choose the registrable domain (`example.com`) when the application may
   move between subdomains. Every subdomain can then ask for the passkey,
   so all of them must be yours.
2. Choose the full host when other hosts of the domain are not yours.
3. Set it explicitly in production (`PASSKEY_RP_ID`), so that a change of
   `AUTH_URL` does not change it silently.
4. `localhost` works over http in development. An IP address does not
   (read).

## Adding a passkey

`PasskeySettings.tsx` is the page. It lists, adds and removes.

1. Offer it after a sign-in, never as a wall in front of the application.
2. It needs a fresh session: with an older one the options request answers
   403 `SESSION_NOT_FRESH` (checked). Somebody at a browser left open
   cannot add their own key. Tell the user to sign in again.
3. A device that holds a passkey of the account already is not a failure.
   It has its own sentence.
4. Show whether a passkey is synced (`backedUp`). One that is not is lost
   with the device: suggest a second one.
5. Tell the user by mail when a passkey was added or removed.

## Signing in

1. **Offer in the field:** `autocomplete="username webauthn"` on the email
   field and one call `signIn.passkey({ autoFill: true })` when the page
   opens. The browser lists the passkeys like saved passwords, and no
   dialog opens for those who have none.
2. **A button:** `signIn.passkey()` opens the dialog. It ends the waiting
   offer by itself.
3. A dialog that was cancelled and one that timed out look the same to the
   page. Say "No passkey was used" and leave the password form usable.
4. The lint rule `jsx-a11y/autocomplete-valid` does not know the value. The
   exception is in `oxlintrc.auth.json`.

## Losing a passkey

The ways back are another passkey, the password with the second factor, and
a reset by mail. The last one makes the mailbox the real key of the
account. For accounts with power over others ask a second person to restore
access instead.

## The second factor

The plugin `twoFactor` with an authenticator app (TOTP). It is for accounts
that sign in with a password.

| Step | Behaviour (checked) |
| --- | --- |
| Enable | Asks for the password; returns the `totpURI` for the QR code and 10 backup codes. Nothing is active yet |
| Confirm | The first right code activates it and gives the session a new token |
| Sign in | The right password answers `twoFactorRedirect: true` and sets a cookie for 10 minutes. There is no session yet |
| Wrong codes | After 5 the attempt is over; the user starts again with the password. After 10 in a row, over all attempts, 429 `ACCOUNT_TEMPORARILY_LOCKED` for 15 minutes, also for the right code and the backup codes (option `accountLockout`) |
| Storage | The secret and the backup codes are encrypted with the secret of the server |

1. Draw the QR code on the page. A web service that draws it for you
   receives the secret.
2. Show the backup codes once, let the user save them, and say that each
   works once.
3. The field for the code: `autocomplete="one-time-code"`,
   `inputmode="numeric"`, and pasting works.
4. No SMS. A phone number can be taken over, and NIST restricts it (read).
   A code by mail is not a second factor for an account that is reset by
   mail.
5. For owners and administrators it is required at the action, by evidence
   about the session (next section).

## Evidence about this session

`twoFactorEnabled` says that the account has a second factor. It does not say
that this session has shown it. An old session from before the enrolment, a
trusted device and a sign-in through a provider all belong to an account with
`twoFactorEnabled: true`. A stolen cookie of such a session passes the
check.

The library does not record how a session was made. The template does, in
`session-guards.ts`:

| The session was made by | `session.assurance` |
| --- | --- |
| A code of the app or a backup code after the password | `two-factor` |
| A passkey, with user verification required | `two-factor` |
| A password alone, a code by mail after it, a trusted device, a provider, a link | `one-factor` |
| Confirming the enrolment, or changing the password, inside a session | `one-factor`, also when it was `two-factor`: the library makes a new session |

1. The server writes the field when the session is created. A client cannot
   set it (`input: false`, checked).
2. `loadActor` passes it to the policy as a part of the actor. The policy stays a pure
   function: `NEEDS_TWO_FACTORS` names the actions, and `decisionOn` answers
   `needs-second-factor` where only the evidence is missing.
3. The route answers 403 `two_factor_required`, and the page offers to sign in again.
   There is no other way up: a new sign-in makes a new session.
4. The endpoints of the library that give rights are guarded by path in
   `hooks.before`: roles, invitations, removal of members, deletion. For an account with
   a second factor, an app **or a passkey**, also those that change it: switching the app
   on or off, new backup codes, adding, renaming or deleting a passkey, and
   `/two-factor/get-totp-uri`. `twoFactorEnabled` stays false for an account with a passkey
   alone: a guard that asks only for it lets the password add a second passkey and sign in
   with "both" factors (run). That one returns the secret of the
   app for the password alone (run with 1.7.32): unguarded, an old session
   and the password are enough to compute codes and sign in with "both" factors. After an upgrade or with a new plugin read its list of endpoints again.

`session-guards.test.ts` holds the refusals: an administrator who has
enrolled and still uses the session from before, and one whose passkey answered without
user verification.

What stays open: the first factor of an account is added in a session with one. Whoever
holds such a session can add a factor of their own. The fresh session and the mail to the user
limit this. For accounts with power over others let a second person confirm the enrolment.
Who lost the only passkey needs a way back that a person checks; the password is not enough.

## What the second factor does not cover

The plugin asks for the code after a sign-in with a password. A sign-in by
passkey, by a social provider or by a link in a mail is not asked (read).
For a passkey that is right. For a social provider it means: the second
factor is the one of the provider. Such a session is `one-factor` here, so
the dangerous actions refuse it.

## Mistakes agents make

1. Opening the passkey dialog when the page loads.
2. `rpID` with a scheme or a port, or taken from the request.
3. Removing the password field because passkeys work on the developer's
   laptop.
4. Treating "password right" as "signed in" and showing the application
   while the code is still missing. The guard asks `/api/session`, which
   says signed out until then.
5. Writing `totpURI` or the backup codes to a log or an error report.
6. Checking `twoFactorEnabled` before a dangerous action. It is a fact about
   the account, not about who holds this session.
