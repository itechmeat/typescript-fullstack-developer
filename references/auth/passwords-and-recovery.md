# Passwords, verification and recovery

Read this when building sign-up, the verification of an address, a password
reset, or a change of password or address. Behaviour of the library was run
on Better Auth 1.7.32. Rules marked "NIST" were read in SP 800-63B-4, those
marked "OWASP" in its cheat sheets.

## Contents

- What an answer must never reveal
- Sign-up
- Verification of the address
- Rules for a password
- The hash
- Reset
- Change of password, address and account
- Mails
- Mistakes agents make

## What an answer must never reveal

Whether an address has an account. A list of who uses a clinic, a dating
site or a competitor's product is worth stealing, and it is the first step
of guessing passwords.

| Step | The page says, always | The truth goes |
| --- | --- | --- |
| Sign-up | "Check your mailbox to go on" | By mail: a link, or "you already have an account" |
| Sign-in | "The email or the password is wrong" | Nowhere |
| Reset request | "If there is an account, a mail is on its way" | By mail |
| Verification again | "If the address needs it, a mail is on its way" | By mail |

The library does its part when it is configured for it (checked):

1. Wrong password and unknown address give the same 401 with the same body,
   in about the same time: it hashes the password in both cases.
2. The reset request gives the same 200.
3. Sign-up with a known address answers **422** by default. With
   `requireEmailVerification: true` it answers 200 with a made-up user, and
   calls `onExistingUserSignUp`, where the template sends the mail.
4. A correct password on an unverified account answers 403
   `EMAIL_NOT_VERIFIED`; a wrong one 401. Only somebody who knows the
   password learns it.

Time also speaks. Hand a mail over without waiting for it: an answer for a
known address must not take a second longer.

Do not add an endpoint "is this address free". A form that checks while the
user types is a service for collecting addresses.

## Sign-up

1. Ask for the address, a password and the name you will show. Nothing
   else.
2. The library ignores unknown fields in the body: a sign-up that sends
   `role` or `emailVerified` changes nothing (checked). Your own fields
   need `input: false` when the user must not set them (read).
3. No session before the address is verified.
4. Addresses are compared in lower case (checked). Do not remove dots or
   what follows a plus sign: for other mail services these are two people.

## Verification of the address

It proves that the person reads the mail of that address. Two things depend
on it: a reset by mail is safe, and a social account can be linked.

The link lives one hour in the template and is sent again when an unverified
user signs in with the right password.

An invitation to an organization is accepted by an unverified account by
default. `requireEmailVerificationOnInvitation: true` closes it.

## Rules for a password

| Rule | Value | Source |
| --- | --- | --- |
| Shortest | 15 when it is the only factor, 8 with a second one | NIST |
| Longest | At least 64 must be allowed; the template allows 128 | NIST |
| Characters | Everything, also spaces and every script; no "one digit, one capital" | NIST |
| Expiry | None. Change only after a sign of a leak | NIST |
| Known leaks | Refuse passwords from known breaches | NIST, OWASP |
| Paste and managers | Allowed, with the right `autocomplete` | OWASP |
| Security questions, hints | None | NIST, OWASP |

The default of the library is 8 to 128 characters. `minPasswordLength: 15`
changes it.

The plugin `haveIBeenPwned` refuses a leaked password with 400
`PASSWORD_COMPROMISED` (checked). It sends the first five characters of the
SHA-1 hash, not the password (read). It needs the network: tests switch it
off with its option `enabled`.

## The hash

The library hashes with scrypt at N=16384, r=16, p=1 (read in its source).
OWASP asks for at least N=16384, r=8, p=5, which is two and a half times the
work, and prefers argon2id. Bun has argon2id built in:

```ts
password: {
  hash: async (password) => Bun.password.hash(password.normalize("NFKC"), "argon2id"),
  verify: async ({ hash, password }) => Bun.password.verify(password.normalize("NFKC"), hash),
}
```

The default of Bun 1.5.0 is 64 MiB and 2 passes (checked), above the OWASP
minimum of 19 MiB and 2. Each sign-in needs that memory while it runs: a
small server needs the rate limit also for this reason.

A project with existing users has hashes of the library.
`Bun.password.verify` throws `PASSWORD_UNSUPPORTED_ALGORITHM` for them
(checked), and nobody can sign in. Ask by the start of the hash:

```ts
import { verifyPassword } from "better-auth/crypto";

verify: async ({ hash, password }) =>
  hash.startsWith("$argon2")
    ? Bun.password.verify(password.normalize("NFKC"), hash)
    : (await Promise.all([verifyPassword({ hash, password }), Bun.password.hash(password, "argon2id")]))[0],
```

The second hash is thrown away. Without it an old account answers in half the
time of an unknown address, and the time tells who has one (measured).
Such a user gets the new hash with the next change of the password.

Never write a hash function of your own, never compare hashes with `===`,
never encrypt a password instead of hashing it.

## Reset

1. The link has a random token, works once (a second use gives 400
   `INVALID_TOKEN`, checked) and lives one hour.
2. `redirectTo` accepts only a trusted origin; another one gives 403
   (checked). Otherwise a real mail of yours leads to a foreign page with
   the token in its address.
3. **It ends every session**, with `revokeSessionsOnPasswordReset: true`.
   People reset a password because they fear that somebody is inside.
4. It does not sign in. The user signs in with the new password and, where
   there is one, the second factor. A reset that signs in lets the mailbox
   replace both factors.
5. The page with the token sends no `Referer` and loads nothing from other
   sites. `secureHeaders()` of Hono sets `no-referrer` for what it serves.
6. A user with a passkey can sign in without a reset. Offer that first.

## Change of password, address and account

| Step | Asks for | Also |
| --- | --- | --- |
| Change of password | The current password | The server ends the other sessions, whatever the request says ([sessions.md](sessions.md)); this session gets a new token |
| Change of address | A fresh session, and a link in the new mailbox | A note to the old address |
| Deleting the account | A fresh session; the password when there is one | Off by default |

`changeEmail` and `deleteUser` are off by default: 400 and 404 (checked).
With a fresh session `/delete-user` asks for no password (checked). Turn it
on with the confirmation by mail (`sendDeleteAccountVerification`, read).

`/change-email` accepts a session of any age and tells the old address nothing
(checked). When you turn it on, refuse an old session for this path in `hooks.before`,
and set `user.changeEmail.sendChangeEmailConfirmation`: it asks the old mailbox first.

## Mails

The template sends **best effort** (`best-effort-mail.ts`). The answer does not
wait for the mail service, because a known address would then be slower than an
unknown one. What that means:

| Case | The mail |
| --- | --- |
| The service refuses it | Lost, with a line in the log |
| The server stops cleanly | Sent, when it is done before the deadline of the stop: `main.ts` waits for `mail.settled()` |
| The process is killed or crashes | Lost, and nothing knows that it was owed |

That is enough for a mail that the user can ask for again: verification and
reset. It is not enough for one that nobody will miss: a changed password, a
removed passkey, an invitation that a process waits for. Those need a
durable handoff: a job row, written before the answer is sent, with a worker that
repeats it ([../architecture/async-work.md](../architecture/async-work.md)). Write
the row for an unknown address too, or do the same work, so that the time of
the answer still tells nothing.

1. A mail that did not ask for an answer says what to do when the reader did
   not start it: nothing.
2. No password, not even a first one, is ever sent.
3. A failed mail is an event in the log with its kind and without the
   address. The page says the same as always.
4. Bounded: three per five minutes and address of the client
   ([rate-limits.md](rate-limits.md)). Otherwise your server fills a
   stranger's mailbox.

## Mistakes agents make

1. "No account with this email" as a helpful error.
2. A reset that leaves the other sessions alive.
3. `await sendMail()` in the handler: slow for known addresses, fast for
   unknown ones, and a 500 when the mail service is down.
4. A rule "at least one special character". People then write
   `Password1!`.
5. Logging the reset link in development, with the same code in production.
