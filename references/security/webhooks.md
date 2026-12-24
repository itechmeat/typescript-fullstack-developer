# Webhooks that arrive

Read this when another service calls your API to report an event: a payment, a
push to a repository, a message to a bot, a bounced mail. How to send webhooks to
addresses of your users is in
[requests-to-given-addresses.md](requests-to-given-addresses.md). Checked on Bun
1.5.0 with Hono 5.0.5, Zod 4.6.7 and version 1.4.2 of the reference library
`standardwebhooks`.

## Contents

- What goes wrong
- The default
- The route
- Twice, late and out of order
- The secret
- Mistakes agents make

## What goes wrong

The address is public and has no session. Whoever finds it can post "invoice paid".
Three things are true of every sender, whatever its product:

1. **Anybody can send.** Only the signature tells the real sender from others.
2. **Everything can come twice.** No answer in time means that the sender tries
   again, also when your work was done.
3. **The order is not promised.** "Cancelled" can come before "created".

## The default

Copy `templates/security/webhook.ts` with its test. `readWebhook` reads the raw
bytes up to a limit, checks the id, the time and the signature, and returns the id and
the text. It speaks Standard Webhooks with a shared secret (HMAC, signatures that start
with `v1,`), and messages went both ways between it and the reference library.
`signWebhook` signs what you send. Signatures with a public key (`v1a`) are not read.

A sender with another format has a function in its SDK. Use that one, hand it the
raw text, and keep the rest of this page.

**The signature belongs to the bytes, not to the value.** `{ "a": 1.0 }`, parsed and
written again, was refused. So nothing may parse the body before the check: no JSON
validator in front of the route, no `c.req.json()`.

## The route

```ts
const Envelope = z.object({ type: z.string(), data: z.unknown().optional() });
const InvoicePaid = z.object({ id: z.string() });

app.post("/webhooks/billing", async (c) => {
  const message = await readWebhook(c.req.raw, { secrets: config.billingSecrets });
  if (!message.ok) return c.body(null, message.error === "too-large" ? 413 : 401);

  const event = Envelope.safeParse(parseJson(message.text)); // undefined for no JSON
  if (!event.success) return c.body(null, 400);
  if (event.data.type !== "invoice.paid") return c.body(null, 204);

  const invoice = InvoicePaid.safeParse(event.data.data);
  if (!invoice.success) return c.body(null, 400);
  await storeOnce(message.id, event.data.type, invoice.data.id);
  return c.body(null, 204);
});
```

1. **Outside the session.** The route stands in a group of its own, before the check
   of the origin, and never reads a cookie:
   [../auth/csrf-and-cors.md](../auth/csrf-and-cors.md).
2. **Store, answer, then work.** The route writes the event and a job, and answers.
   Work inside the request runs into the time limit of the sender, which then sends
   again while the first run is still going.
3. **An unknown type gets a 2xx**, whatever its payload looks like: the type is read
   before the payload is checked. With an error the sender repeats it for days, and
   some senders switch the address off.
4. **An error of yours gets a 5xx.** When the event could not be stored, say so: the
   repeat is what saves it. Never catch and answer 200. **`await` the store**: without
   it the route answered 204 and the insert failed after that.
5. **`z.object`, not `z.strictObject`.** The sender adds fields without asking you.
6. **Log the id, the type and the outcome**, never the body, the signature or the
   secret.

## Twice, late and out of order

`storeOnce` is one transaction: the id into a table with a unique key, and the job
only when the id was new. With `bun:sqlite`, where a transaction is synchronous:

```ts
const storeOnce = db.transaction((id: string, type: string, subject: string) => {
  if (insertEvent.run(id, Date.now()).changes === 0) return; // ON CONFLICT DO NOTHING
  insertJob.run(type, JSON.stringify({ id: subject }));
});
```

1. A separate "have I seen it?" before the insert lets two deliveries at the same
   moment both pass. The unique key decides.
2. The key names the sender as well when several senders share the table.
3. Keep the ids longer than the sender repeats, then delete them.
4. **Treat the event as a hint.** The job asks the service for the present state of the
   object, so a late event brings nothing old back.
5. **Two such jobs can still end in the wrong order**: the first asks, the second asks and
   writes, then the first writes what is old by now. Write only when the version or the
   time of the change is newer than the stored one, in the `WHERE` of the update. Where
   the service gives neither, let one job per object run at a time.
6. Events do get lost. For money and access, a job compares both sides once a day.

Jobs, leases and retries are in
[../architecture/async-work.md](../architecture/async-work.md).

## The secret

1. One secret per sender and per environment. With a shared one, a message of the
   test account is valid in production.
2. It comes from the settings, and the start fails without it. An empty key signs for
   everybody; the template throws for that, for a damaged secret and for a limit that is
   no number.
3. To replace it, accept both for a while: `secrets` is a list. Remove the old one
   when the sender uses the new one.
4. A list of the sender's addresses is a second wall, not a replacement.

## Mistakes agents make

1. `===` between two signatures. It ends at the first different character, and the
   time tells how much was right.
2. `timingSafeEqual` without a look at the lengths: it throws when they differ, so a
   short forged signature makes a 500.
3. The signature is checked and its time is not: a recorded message is valid for ever.
4. The check is skipped when the secret is missing or `NODE_ENV` is not `production`.
5. `amount` or `plan` is taken from the event and trusted, when your own order says
   what was agreed.
6. A test that sends only a good signature. Send a changed body, an old time and no
   header, and see 401 each time.
