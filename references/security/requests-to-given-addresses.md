# Requests to an address from outside

Read this when the server asks an address that a user, a partner or a stored
record gave: a webhook, a link preview, an import by URL, an avatar, an
OpenID or OAuth document. Checked on Bun 1.5.0.

## Contents

- What goes wrong
- What Bun's fetch does
- The default
- Webhooks
- What the code cannot do
- Mistakes agents make

## What goes wrong

The server stands inside the network. `http://169.254.169.254/` is the
metadata service of many clouds and hands out credentials,
`http://localhost:5432` is the database, and an admin page without a password
trusts everybody who reaches it. The request comes from your server, so they
all answer (server-side request forgery).

## What Bun's fetch does

Each line was run:

1. **`fetch("file:///etc/passwd")` reads the file.** So a schema that accepts
   any URL is a way to read the disk. `data:` works too. A redirect from
   `http:` to `file:` is refused.
2. **It follows redirects by itself.** A public address that answers `302` to
   an internal one is enough, when only the first address was checked. On the
   way to another host it drops `authorization` and `cookie`.
3. **`new URL()` brings IPv4 into one form:** `2130706433`, `0x7f.1`,
   `0177.0.0.1` and `127.1` all become `127.0.0.1`. It does not do that for
   `[::ffff:127.0.0.1]`, `localhost.` with a dot, or a public name such as
   `127.0.0.1.nip.io` that resolves to a private address. A check of the text
   misses all three.
4. **An address can be pinned:** `fetch("https://<address>/", { headers: {
   host }, tls: { serverName: host } })` connects to the address and checks
   the certificate against the name. Without `serverName` the handshake
   failed.

## The default

Copy `templates/security/safe-fetch.ts`. It allows `https:` on the usual port,
resolves the name once, refuses it when one address is not public, connects to
the address it checked, repeats that for every redirect, and stops after a
time and a number of bytes. It sends a GET. To deliver a webhook, add the
method, the body and the signature header to `connect`, follow no redirect, and
try the next address only when a second delivery does no harm.

1. **Known partners: give the list of their hosts** (`hosts` of the template).
   It is compared for equality, not with `endsWith` or a pattern, and again
   after every redirect: a check of the first address alone lets a partner, or
   an open redirect on its site, send the request to any public host.
2. **One answer for every refusal.** Different texts or times for "refused"
   and "no route" let a stranger draw a map of the network.
3. **Never hand the answer on as it is.** Take the fields you need. An image
   goes out with its checked type and `X-Content-Type-Options: nosniff`.
4. **No secrets of yours in the request.** No internal token, no cookie.

## Webhooks

1. Check the address when it is saved, for the message to the user, and again
   at every delivery: the name may point elsewhere by then.
2. Deliver from a job with a limit of attempts, not inside the request of the
   user (`references/architecture/async-work.md`).
3. Sign the body with a secret per receiver. For one that arrives, compute the
   signature over the raw bytes and compare with `timingSafeEqual` from
   `node:crypto`. It throws when the lengths differ: compare the lengths first
   and answer 401.

## What the code cannot do

The network is the second wall: a rule that stops the application from
reaching the metadata service and the internal ranges holds also for a library
that sends requests on its own, such as a PDF renderer or a headless browser.
For a browser that opens pages of strangers it is the only wall.

## Mistakes agents make

1. `z.url()` as the whole check. It accepts `file:` and `http://localhost`.
2. `if (host === "localhost" || host.startsWith("10."))`.
3. A lookup for the check and then `fetch(url)`, which looks the name up again.
4. A check of the first address and `redirect: "follow"`.
