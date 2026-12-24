/**
 * Laws of webhook.ts. Runs under `bun test`.
 *
 *   W1  What was signed is accepted, for every id and every body, however the body
 *       is cut into pieces, and the text is its UTF-8 text without a leading BOM.
 *   W2  One changed byte of the body, another id or another time is refused. An id
 *       with a full stop is neither signed nor read, so no two messages share a
 *       signature.
 *   W3  A message is accepted exactly up to the allowed age, also when the clock
 *       of the sender is ahead, and the age counts when the body is complete.
 *   W4  Any of the valid secrets is accepted, any other is refused, and so it is
 *       with several signatures in the header.
 *   W5  A body passes exactly up to the limit, whatever its length header says and
 *       however it is cut.
 *   W6  No broken header is accepted or makes the function throw, also not one with
 *       a right signature over a broken id or time, or a right signature with
 *       characters added or taken away.
 *   W7  A secret that is missing, damaged, too short or too long throws, and so does
 *       a limit that is no whole number. The body is not read before that.
 *
 * The seeded faults that these laws catch, each one tried: no time or no id in the
 * signature, no check of the time, no second check after the body, a full stop allowed
 * in the id, any text taken for a time, only the first secret compared, no look at the
 * lengths, damaged base64 accepted, other bounds for a secret, no check of the limits,
 * the body read before the setup is checked, the length taken from the header, and only
 * the last piece of the body counted.
 */

import { describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";

import * as fc from "fast-check";

import { readWebhook, signWebhook } from "./webhook.ts";
import type { WebhookOptions, WebhookResult } from "./webhook.ts";

const NOW = 1_800_000_000_000;
const LIMITS = { bytes: 1000, seconds: 300 };
const secretOf = (byte: number, length = 32): string =>
  `whsec_${Buffer.alloc(length, byte).toString("base64")}`;
const SECRET = secretOf(1);
const UNSIGNED: WebhookResult = { ok: false, error: "unsigned" };

const id = fc.stringMatching(/^[!-\-/-~]{1,40}$/u);
const text = fc.string({ unit: "binary", maxLength: 200 });
const cuts = fc.array(fc.integer({ min: 1, max: 300 }), { maxLength: 8 });
const bytes = (value: string): Buffer => Buffer.from(value, "utf8");

/** The body in pieces of these sizes, the rest as the last one. */
function inPieces(body: Uint8Array, sizes: readonly number[]): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller): void {
      let from = 0;
      for (const size of [...sizes, body.length]) {
        if (from < body.length)
          controller.enqueue(new Uint8Array(body.subarray(from, from + size)));
        from += size;
      }
      controller.close();
    },
  });
}

type Body = string | Uint8Array<ArrayBuffer> | ReadableStream<Uint8Array>;

const post = (headers: Record<string, string>, body: Body): Request =>
  new Request("https://app.example/hooks", { method: "POST", headers, body });

const read = (
  headers: Record<string, string>,
  body: Uint8Array,
  options: Partial<WebhookOptions> = {},
): Promise<WebhookResult> =>
  readWebhook(post(headers, new Uint8Array(body)), {
    secrets: [SECRET],
    limits: LIMITS,
    now: () => NOW,
    ...options,
  });

/** A right signature over whatever the parts are, made without the template. */
function signedRaw(name: string, seconds: string, body: Uint8Array): Record<string, string> {
  const mac = createHmac("sha256", Buffer.alloc(32, 1)).update(`${name}.${seconds}.`).update(body);
  return {
    "webhook-id": name,
    "webhook-timestamp": seconds,
    "webhook-signature": `v1,${mac.digest("base64")}`,
  };
}

describe("a signed webhook", () => {
  test("W1 is accepted with the text that was sent", async () => {
    await fc.assert(
      fc.property(id, text, cuts, async (name, value, sizes) => {
        const body = bytes(value);
        const request = post(signWebhook(SECRET, name, body, NOW), inPieces(body, sizes));
        const result = await readWebhook(request, { secrets: [SECRET], now: () => NOW });
        expect(result).toEqual({ ok: true, id: name, text: value.replace(/^\uFEFF/u, "") });
      }),
      { examples: [["a", "\uFEFF{}", []]] },
    );
  });

  test("W2 is refused after any change", async () => {
    const flip = fc.integer({ min: 1, max: 255 });
    await fc.assert(
      fc.property(id, text, fc.nat(), flip, async (name, value, at, bits) => {
        const body = bytes(`{${value}}`);
        const headers = signWebhook(SECRET, name, body, NOW);
        const other = Buffer.from(body);
        const place = at % other.length;
        other[place] = (other[place] ?? 0) ^ bits;
        expect(await read(headers, other)).toEqual(UNSIGNED);
        expect(await read({ ...headers, "webhook-id": `${name}x` }, body)).toEqual(UNSIGNED);
        const later = String(NOW / 1000 + 1);
        expect(await read({ ...headers, "webhook-timestamp": later }, body)).toEqual(UNSIGNED);
      }),
    );
  });

  test("W2 has an id without a full stop", async () => {
    await fc.assert(
      fc.property(id, id, async (left, right) => {
        const name = `${left}.${right}`;
        expect(() => signWebhook(SECRET, name, bytes("{}"), NOW)).toThrow(/full stop/u);
        const headers = signedRaw(name, String(NOW / 1000), bytes("{}"));
        expect(await read(headers, bytes("{}"))).toEqual(UNSIGNED);
      }),
    );
  });

  test("W3 is accepted exactly up to the allowed age", async () => {
    await fc.assert(
      fc.property(fc.integer({ min: -600, max: 600 }), async (age) => {
        const body = bytes("{}");
        const headers = signWebhook(SECRET, "a", body, NOW - age * 1000);
        const isYoung = Math.abs(age) <= LIMITS.seconds;
        expect((await read(headers, body)).ok).toBe(isYoung);
        const fresh = signWebhook(SECRET, "a", body, NOW);
        const times = [NOW, NOW + age * 1000];
        const slow = await read(fresh, body, { now: () => times.shift() ?? NOW + age * 1000 });
        expect(slow.ok).toBe(isYoung);
      }),
      { examples: [[300], [301], [-300], [-301]] },
    );
  });

  test("W4 is accepted with every valid secret and no other", async () => {
    const set = fc.uniqueArray(fc.integer({ min: 1, max: 9 }), { minLength: 1, maxLength: 3 });
    await fc.assert(
      fc.property(set, set, async (valid, used) => {
        const body = bytes("{}");
        const all = used.map((byte) => signWebhook(secretOf(byte), "a", body, NOW));
        const signature = all.map((headers) => headers["webhook-signature"]).join(" ");
        const headers = { ...all[0], "webhook-signature": `v2,AAAA ${signature}` };
        const secrets = valid.map((byte) => secretOf(byte));
        const result = await read(headers, body, { secrets });
        expect(result.ok).toBe(used.some((byte) => valid.includes(byte)));
      }),
    );
  });

  test("W5 passes exactly up to the limit", async () => {
    await fc.assert(
      fc.property(fc.integer({ min: 0, max: 2 * LIMITS.bytes }), cuts, async (size, sizes) => {
        const body = Buffer.alloc(size, 97);
        const headers = { ...signWebhook(SECRET, "a", body, NOW), "content-length": "1" };
        const options = { secrets: [SECRET], limits: LIMITS, now: () => NOW };
        const result = await readWebhook(post(headers, inPieces(body, sizes)), options);
        if (size <= LIMITS.bytes) expect(result.ok).toBe(true);
        else expect(result).toEqual({ ok: false, error: "too-large" });
      }),
      {
        examples: [
          [LIMITS.bytes, []],
          [LIMITS.bytes + 1, []],
          [LIMITS.bytes + 1, [LIMITS.bytes]],
        ],
      },
    );
  });
});

describe("broken headers", () => {
  test("W6 are refused and do not throw", async () => {
    const value = fc.oneof(
      fc.constantFrom("", "v1,", "v1", "NaN", "-1", "1e9", "0x6b49d200", String(NOW / 1000)),
      fc.stringMatching(/^[!-~]{0,60}$/u),
    );
    await fc.assert(
      fc.property(value, value, value, async (name, time, signature) => {
        const headers = {
          "webhook-id": name,
          "webhook-timestamp": time,
          "webhook-signature": signature,
        };
        expect(await read(headers, bytes("{}"))).toEqual(UNSIGNED);
      }),
    );
    expect(await read({}, bytes("{}"))).toEqual(UNSIGNED);
  });

  test.each([
    ["", "1800000000"],
    ["a b", "1800000000"],
    ["a".repeat(256), "1800000000"],
    ["a", "1800000000.0"],
    ["a", "18e8"],
    ["a", "+1800000000"],
    ["a", "0x6b49d200"],
    ["a", "0001800000000"],
  ])("W6 are refused with a right signature: id %p, time %p", async (name, seconds) => {
    const headers = signedRaw(name, seconds, bytes("{}"));
    expect(await read(headers, bytes("{}"))).toEqual(UNSIGNED);
  });

  test("W6 are refused when a right signature is damaged", async () => {
    const good = signWebhook(SECRET, "a", bytes("{}"), NOW);
    const right = good["webhook-signature"] ?? "";
    const place = fc.integer({ min: 0, max: right.length });
    const extra = fc.stringMatching(/^[!-~]{0,3}$/u);
    await fc.assert(
      fc.property(place, fc.nat({ max: 3 }), extra, async (at, drop, added) => {
        const signature = right.slice(0, at) + added + right.slice(at + drop);
        const result = await read({ ...good, "webhook-signature": signature }, bytes("{}"));
        expect(result.ok).toBe(signature === right);
      }),
    );
  });
});

describe("a wrong setup", () => {
  const rejects = async (options: Partial<WebhookOptions>, reason: RegExp): Promise<void> => {
    const request = post(signWebhook(SECRET, "a", bytes("{}"), NOW), "{}");
    const all = { secrets: [SECRET], limits: LIMITS, now: () => NOW, ...options };
    await expect(readWebhook(request, all)).rejects.toThrow(reason);
    expect(request.bodyUsed).toBe(false);
  };

  test.each([
    { secrets: [] },
    { secrets: [""] },
    { secrets: ["whsec_"] },
    { secrets: [SECRET, ""] },
    { secrets: ["x".repeat(64)] },
    { secrets: [secretOf(1, 23)] },
    { secrets: [secretOf(1, 65)] },
    { secrets: [`${SECRET}\n`] },
    { secrets: [`${SECRET}!`] },
    { secrets: [SECRET.replace(/=+$/u, "")] },
  ])("W7 throws for $secrets", async ({ secrets }) => {
    await rejects({ secrets }, /secret/u);
  });

  test("W7 accepts the shortest and the longest secret", async () => {
    for (const secret of [secretOf(1, 24), secretOf(1, 64)]) {
      const headers = signWebhook(secret, "a", bytes("{}"), NOW);
      expect((await read(headers, bytes("{}"), { secrets: [secret] })).ok).toBe(true);
    }
  });

  test.each([Number.NaN, Number.POSITIVE_INFINITY, -1, 1.5])(
    "W7 throws for a limit of %p",
    async (limit) => {
      await rejects({ limits: { ...LIMITS, bytes: limit } }, /limits/u);
      await rejects({ limits: { ...LIMITS, seconds: limit } }, /limits/u);
    },
  );
});
