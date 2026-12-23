/**
 * Template: the server part of Web Push on Bun with Hono: storing
 * subscriptions and sending messages. Place it at server/push-server.ts and mount
 * it behind the auth middleware of the app: app.route("/api/push", pushRoutes(...)).
 * server/ is a package of its own, tested with `bun test`, apart from the
 * front end and its Vitest run (references/pwa/vite-setup.md). A refusal has
 * the error shape of the topic `hono`: copy its error-body.ts next to this file.
 *
 * The rules (references/pwa/push-notifications.md):
 * - A subscription is a capability URL: whoever knows the endpoint can
 *   send to that device. Store it per signed-in user, never log it, and
 *   delete it when the user signs out or turns notifications off.
 * - The endpoint is a URL from the client that the server will POST to. So
 *   it must belong to a push service on the list below. A list of what is
 *   forbidden does not do: a public name can point to an address of the
 *   inner network. Redirects are refused, or an allowed host could send the
 *   request on. The network of the deployment allows outgoing requests to
 *   these hosts only: this code cannot see what a name resolves to.
 * - web-push 4.0.0 encrypts and signs (aes128gcm, VAPID). It sends with
 *   node:https; this module sends with fetch so a test can point it at a
 *   local fake push service. `generateRequestDetails` does the crypto.
 * - 404 and 410 from the push service mean the subscription is gone:
 *   delete it. No answer, 408, 429 and 5xx: try again later. Any other answer
 *   (a wrong VAPID key, a message that is too long) is a refusal that a
 *   repetition does not change. Every send sets a TTL.
 * - The VAPID private key comes from the environment, never the bundle;
 *   only the public key reaches the client.
 *
 * How to adapt: edit the SUBJECT block; replace the memory store.
 * Checked against web-push 4.0.0, Hono 5.0.5, Zod 4.6.7, Bun 1.5.0.
 */

import { createECDH, createHash } from "node:crypto";

import { type Context, Hono } from "hono";
import { validator } from "hono/validator";
import { generateRequestDetails } from "web-push";
import * as z from "zod";

import type { PushMessage } from "../src/pwa/push-message.ts";
import { invalidInput } from "./error-body.ts";

// SUBJECT: who the user is, and how long a message may wait ------------------

export type UserOf = (c: Context) => string;
/** Seconds a push service keeps an undelivered message. */
export const DEFAULT_TTL = 24 * 60 * 60;
/** How long a push service may take to answer. The next device waits for it. */
const SEND_LIMIT_MS = 10_000;
/**
 * The push services of the browsers the app supports. A leading dot allows
 * every host below that name. A browser with a service of its own needs a line.
 */
const PUSH_SERVICES = [
  "fcm.googleapis.com", // Chrome and other Chromium browsers
  "updates.push.services.mozilla.com", // Firefox
  ".push.apple.com", // Safari
  ".notify.windows.com", // Edge on Windows
] as const;

// ----------------------------------------------------------------------------

const base64url = /^[A-Za-z0-9_-]+$/;
const isPushService = (value: string): boolean => {
  const url = URL.parse(value);
  // `origin` leaves out nothing that matters: another port or scheme makes it differ.
  if (url === null || url.origin !== `https://${url.hostname}`) return false;
  if (url.username !== "" || url.password !== "") return false;
  return PUSH_SERVICES.some((service) =>
    service.startsWith(".") ? url.hostname.endsWith(service) : url.hostname === service,
  );
};

/** Whether a key is a point on P-256. Encrypting for any other key throws. */
const isPublicKey = (value: string): boolean => {
  const own = createECDH("prime256v1");
  own.generateKeys();
  try {
    own.computeSecret(Buffer.from(value, "base64url"));
    return true;
  } catch {
    // Any error says the same: no message can be encrypted for this key.
    return false;
  }
};

export const PushSubscriptionSchema = z.object({
  // abort: a refine still runs after a failed format check unless the check aborts.
  endpoint: z
    .url({ abort: true })
    .max(2048)
    .refine(isPushService, "endpoint must belong to a known push service"),
  expirationTime: z.number().nullable().optional(),
  keys: z.object({
    p256dh: z
      .string()
      .regex(base64url, { abort: true })
      .length(87, { abort: true })
      .refine(isPublicKey, "p256dh must be a point on P-256"),
    auth: z.string().regex(base64url).length(22),
  }),
});
export type PushSubscriptionInput = z.infer<typeof PushSubscriptionSchema>;

const UnsubscribeSchema = z.object({ endpoint: z.string().max(2048) });

export interface SubscriptionStore {
  upsert(userId: string, subscription: PushSubscriptionInput): Promise<void>;
  remove(endpoint: string): Promise<void>;
  forUser(userId: string): Promise<readonly PushSubscriptionInput[]>;
}

export function createMemorySubscriptionStore(): SubscriptionStore {
  const byEndpoint = new Map<string, { userId: string; subscription: PushSubscriptionInput }>();
  return {
    upsert: async (userId, subscription) =>
      void byEndpoint.set(subscription.endpoint, { userId, subscription }),
    remove: async (endpoint) => void byEndpoint.delete(endpoint),
    forUser: async (userId) =>
      [...byEndpoint.values()].filter((e) => e.userId === userId).map((e) => e.subscription),
  };
}

const json = <T extends z.ZodType>(schema: T) =>
  validator("json", (value, c) => {
    const parsed = schema.safeParse(value);
    return parsed.success
      ? parsed.data
      : c.json({ error: invalidInput("json", parsed.error.issues) }, 400);
  });

export function pushRoutes(store: SubscriptionStore, userOf: UserOf) {
  return new Hono()
    .post("/subscriptions", json(PushSubscriptionSchema), async (c) => {
      await store.upsert(userOf(c), c.req.valid("json"));
      return c.body(null, 204);
    })
    .delete("/subscriptions", json(UnsubscribeSchema), async (c) => {
      const { endpoint } = c.req.valid("json");
      const own = await store.forUser(userOf(c));
      if (own.some((s) => s.endpoint === endpoint)) await store.remove(endpoint);
      return c.body(null, 204);
    });
}

export interface Vapid {
  /** mailto: or https: contact of the operator. Not a localhost address. */
  readonly subject: string;
  readonly publicKey: string;
  readonly privateKey: string;
}

export interface SendReport {
  readonly delivered: number;
  readonly removed: number;
  readonly retryLater: number;
  /** Answers that a repetition does not change: look at the VAPID keys and the message. */
  readonly refused: number;
}

export async function sendToUser(
  store: SubscriptionStore,
  userId: string,
  message: PushMessage,
  vapid: Vapid,
  options: {
    readonly ttl?: number;
    readonly urgency?: "very-low" | "low" | "normal" | "high";
    readonly send?: (url: string, init: RequestInit) => Promise<Response>;
  } = {},
): Promise<SendReport> {
  const send = options.send ?? fetch;
  let delivered = 0;
  let removed = 0;
  let retryLater = 0;
  let refused = 0;
  for (const subscription of await store.forUser(userId)) {
    // Again at the send: a row can be older than these rules, and one bad row must not
    // stop the others.
    if (!isPushService(subscription.endpoint) || !isPublicKey(subscription.keys.p256dh)) {
      await store.remove(subscription.endpoint);
      removed += 1;
      continue;
    }
    // Only endpoint and keys: @types/web-push 3.6.4 (written for 3.x) refuses
    // an optional expirationTime under exactOptionalPropertyTypes.
    const target = { endpoint: subscription.endpoint, keys: subscription.keys };
    const details = generateRequestDetails(target, JSON.stringify(message), {
      vapidDetails: vapid,
      TTL: options.ttl ?? DEFAULT_TTL,
      urgency: options.urgency ?? "normal",
      // Same topic replaces an undelivered older message on the push service. A topic has at
      // most 32 characters of base64url; a digest keeps different tags apart.
      topic: createHash("sha256").update(message.tag).digest("base64url").slice(0, 32),
    });
    // web-push 4.0.0 puts numbers (TTL, Content-Length) into headers typed as
    // strings; the Headers constructor turns every value into a string.
    const headers = new Headers(details.headers);
    // A copy as Uint8Array<ArrayBuffer>: with the "dom" lib in the program TypeScript 7 refuses a
    // Buffer<ArrayBufferLike> as a body.
    let response: Response;
    try {
      response = await send(details.endpoint, {
        method: details.method,
        headers,
        body: new Uint8Array(details.body),
        redirect: "error",
        signal: AbortSignal.timeout(SEND_LIMIT_MS),
      });
    } catch {
      // No connection, no answer in time, or a redirect. The other devices still get their message.
      retryLater += 1;
      continue;
    }
    const { ok, status } = response;
    if (status === 404 || status === 410) {
      await store.remove(subscription.endpoint);
      removed += 1;
    } else if (ok) delivered += 1;
    else if (status === 408 || status === 429 || status >= 500) retryLater += 1;
    else refused += 1;
  }
  return { delivered, removed, retryLater, refused };
}
