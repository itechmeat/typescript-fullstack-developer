/**
 * Template: receive and send signed webhooks. Place it at `src/webhook.ts`.
 *
 * The address of a webhook is public, so whoever finds it can post to it. The
 * signature is the only proof of who sent the message. `readWebhook`
 *
 *   1. reads the raw bytes up to a limit, whatever `content-length` says;
 *   2. refuses a message whose time is too far from the clock of the server, also
 *      when it became too old while its body was arriving;
 *   3. computes the signature over the id, the time and the bytes as they came,
 *      and compares without leaking how much of it was right;
 *   4. accepts every secret in the list, so that a secret can be replaced
 *      without losing messages.
 *
 * It returns the id and the body as UTF-8 text. Parse the text after that, never before, and
 * store the id: a message with a good signature can still arrive twice.
 *
 * The format is that of Standard Webhooks with a shared secret (HMAC, `v1`): the
 * headers `webhook-id`, `webhook-timestamp` in seconds and `webhook-signature` with
 * `v1,<base64>`. An id has no full stop: it separates the signed parts, and with one
 * in the id two different messages would have the same signature.
 *
 * How to adapt: SUBJECT marks the limits. A service with a format of its own is
 * read with the function of its SDK, which also needs the raw text of the body.
 *
 * Runs on Bun and Node.js. Reading: references/security/webhooks.md
 */

import { createHmac, timingSafeEqual } from "node:crypto";

export interface WebhookLimits {
  readonly bytes: number;
  readonly seconds: number;
}

// SUBJECT: the largest body you expect, and how old a message may be.
const LIMITS: WebhookLimits = { bytes: 256 * 1024, seconds: 5 * 60 };
const PREFIX = "whsec_";
const KEY_BYTES = { least: 24, most: 64 };
/** Visible ASCII without the full stop. */
const ID = /^[!-\-/-~]{1,255}$/u;

/** `unsigned` is answered with 401 and `too-large` with 413, without the reason. */
export type WebhookRefusal = "unsigned" | "too-large";

export type WebhookResult =
  | { readonly ok: true; readonly id: string; readonly text: string }
  | { readonly ok: false; readonly error: WebhookRefusal };

export interface WebhookOptions {
  /** The secrets that are valid now, `whsec_` and base64. Two while one is replaced. */
  readonly secrets: readonly string[];
  readonly limits?: WebhookLimits;
  /** The clock in milliseconds. */
  readonly now?: () => number;
}

/** A wrong secret is a mistake of the setup, so it throws: an empty key signs for everybody. */
function keyOf(secret: string): Buffer {
  const text = secret.startsWith(PREFIX) ? secret.slice(PREFIX.length) : "";
  const key = Buffer.from(text, "base64");
  // Buffer skips what is no base64, so only a text that comes back the same was whole.
  const isWhole = key.toString("base64") === text;
  if (!isWhole || key.length < KEY_BYTES.least || key.length > KEY_BYTES.most) {
    throw new Error(
      `A webhook secret is ${PREFIX} and base64 of ${KEY_BYTES.least} to ${KEY_BYTES.most} bytes`,
    );
  }
  return key;
}

/** `NaN` or a missing number would switch the limit off without a word. */
function checkLimits({ bytes, seconds }: WebhookLimits): void {
  if (![bytes, seconds].every((limit) => Number.isSafeInteger(limit) && limit >= 0)) {
    throw new Error("The limits of a webhook are whole numbers from 0");
  }
}

function signatureOf(key: Buffer, id: string, seconds: string, body: Uint8Array): Buffer {
  const digest = createHmac("sha256", key)
    .update(`${id}.${seconds}.`)
    .update(body)
    .digest("base64");
  return Buffer.from(`v1,${digest}`);
}

/** The headers of a message that you send. Keep `id` the same when you send it again. */
export function signWebhook(
  secret: string,
  id: string,
  body: Uint8Array,
  now: number = Date.now(),
): Record<string, string> {
  if (!ID.test(id)) throw new Error("The id of a webhook is visible ASCII without a full stop");
  const seconds = String(Math.floor(now / 1000));
  return {
    "webhook-id": id,
    "webhook-timestamp": seconds,
    "webhook-signature": signatureOf(keyOf(secret), id, seconds, body).toString(),
  };
}

async function readUpTo(request: Request, limit: number): Promise<Uint8Array | undefined> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of request.body ?? []) {
    if (!(chunk instanceof Uint8Array)) throw new TypeError("The body is no stream of bytes");
    size += chunk.byteLength;
    if (size > limit) return undefined;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export async function readWebhook(
  request: Request,
  { secrets, limits = LIMITS, now = Date.now }: WebhookOptions,
): Promise<WebhookResult> {
  const keys = secrets.map(keyOf);
  if (keys.length === 0) throw new Error("No webhook secret is set");
  checkLimits(limits);

  const id = request.headers.get("webhook-id") ?? "";
  const seconds = request.headers.get("webhook-timestamp") ?? "";
  const isInTime = (): boolean => Math.abs(now() / 1000 - Number(seconds)) <= limits.seconds;
  if (!ID.test(id) || !/^\d{1,12}$/u.test(seconds) || !isInTime()) {
    return { ok: false, error: "unsigned" };
  }

  const body = await readUpTo(request, limits.bytes);
  if (body === undefined) return { ok: false, error: "too-large" };

  // The header holds several signatures while the sender replaces a secret.
  const given = (request.headers.get("webhook-signature") ?? "")
    .split(" ")
    .map((signature) => Buffer.from(signature));
  const isSigned = keys
    .map((key) => signatureOf(key, id, seconds, body))
    .some((right) =>
      given.some((one) => one.length === right.length && timingSafeEqual(one, right)),
    );
  if (!isSigned || !isInTime()) return { ok: false, error: "unsigned" };
  return { ok: true, id, text: new TextDecoder().decode(body) };
}
