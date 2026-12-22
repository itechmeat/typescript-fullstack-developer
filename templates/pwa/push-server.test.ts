/**
 * Template: the push server against a local fake push service. Place it
 * next to push-server.ts, in the server package. Run with `bun run test`
 * there, which is `bun test`: the server runs on Bun, and so does its test.
 *
 * The fake service decrypts each message as a browser would (RFC 8291,
 * aes128gcm), so the test proves that web-push's encryption works under
 * Bun, not only that a request was made.
 * SUBJECT: add the cases of the project's own rules next to these.
 */

import { afterAll, beforeAll, expect, test } from "bun:test";
import { createDecipheriv, createECDH, createHmac, randomBytes } from "node:crypto";

import { generateVAPIDKeys } from "web-push";

import {
  createMemorySubscriptionStore,
  type PushSubscriptionInput,
  PushSubscriptionSchema,
  pushRoutes,
  sendToUser,
} from "./push-server.ts";

/** A browser's side of one subscription: its key pair and auth secret. */
function browserKeys() {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  const auth = randomBytes(16);
  return {
    ecdh,
    auth,
    p256dh: ecdh.getPublicKey().toString("base64url"),
    authText: auth.toString("base64url"),
  };
}

const hmac = (key: Buffer, data: Buffer) => createHmac("sha256", key).update(data).digest();

/** RFC 8291 section 3 and RFC 8188: what a browser does with the body. */
function decrypt(body: Buffer, keys: ReturnType<typeof browserKeys>): string {
  const salt = body.subarray(0, 16);
  const idLength = body.readUInt8(20);
  const serverPublic = body.subarray(21, 21 + idLength);
  const ciphertext = body.subarray(21 + idLength);
  const shared = keys.ecdh.computeSecret(serverPublic);
  const info = Buffer.concat([
    Buffer.from("WebPush: info\0"),
    keys.ecdh.getPublicKey(),
    serverPublic,
  ]);
  const ikm = hmac(hmac(keys.auth, shared), Buffer.concat([info, Buffer.from([1])]));
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.from("Content-Encoding: aes128gcm\0\x01")).subarray(0, 16);
  const nonce = hmac(prk, Buffer.from("Content-Encoding: nonce\0\x01")).subarray(0, 12);
  const decipher = createDecipheriv("aes-128-gcm", cek, nonce);
  decipher.setAuthTag(ciphertext.subarray(-16));
  const padded = Buffer.concat([decipher.update(ciphertext.subarray(0, -16)), decipher.final()]);
  return padded.subarray(0, padded.lastIndexOf(2)).toString("utf8");
}

const vapid = { subject: "mailto:ops@example.com", ...generateVAPIDKeys() };
const received: { path: string; headers: Headers; body: Buffer }[] = [];
let service: ReturnType<typeof Bun.serve>;
const SERVICE = "https://fcm.googleapis.com";
/** The real request of the module, sent to the fake service instead of the real host. */
const send = (url: string, init: RequestInit) =>
  fetch(`http://127.0.0.1:${service.port}${new URL(url).pathname}`, init);
const message = { title: "x", body: "", tag: "t", url: "/" };

beforeAll(() => {
  service = Bun.serve({
    port: 0,
    async fetch(request) {
      const path = new URL(request.url).pathname;
      received.push({
        path,
        headers: request.headers,
        body: Buffer.from(await request.arrayBuffer()),
      });
      if (path === "/moved") return Response.redirect("/internal", 307);
      return new Response(null, { status: path === "/gone" ? 410 : 201 });
    },
  });
});

afterAll(() => service.stop(true));

test("a message reaches the push service encrypted, signed and with a TTL", async () => {
  const keys = browserKeys();
  const store = createMemorySubscriptionStore();
  await store.upsert("u1", {
    endpoint: `${SERVICE}/ok`,
    keys: { p256dh: keys.p256dh, auth: keys.authText },
  });
  const report = await sendToUser(
    store,
    "u1",
    { title: "Hi", body: "Two new", tag: "inbox", url: "/inbox" },
    vapid,
    { send },
  );
  expect(report).toEqual({ delivered: 1, removed: 0, retryLater: 0 });
  const request = received.find((r) => r.path === "/ok");
  expect(request?.headers.get("content-encoding")).toBe("aes128gcm");
  expect(request?.headers.get("ttl")).toBe(String(24 * 60 * 60));
  expect(request?.headers.get("authorization")).toStartWith("vapid t=");
  expect(request?.headers.get("authorization")).toContain(`k=${vapid.publicKey}`);
  expect(JSON.parse(decrypt(request?.body ?? Buffer.alloc(0), keys))).toEqual({
    title: "Hi",
    body: "Two new",
    tag: "inbox",
    url: "/inbox",
  });
});

test("a subscription the push service reports gone is deleted", async () => {
  const keys = browserKeys();
  const store = createMemorySubscriptionStore();
  await store.upsert("u1", {
    endpoint: `${SERVICE}/gone`,
    keys: { p256dh: keys.p256dh, auth: keys.authText },
  });
  expect((await sendToUser(store, "u1", message, vapid, { send })).removed).toBe(1);
  expect(await store.forUser("u1")).toEqual([]);
});

test("only a known push service is called, and it cannot send the request on", async () => {
  const keys = browserKeys();
  const store = createMemorySubscriptionStore();
  const add = (endpoint: string) =>
    store.upsert("u1", { endpoint, keys: { p256dh: keys.p256dh, auth: keys.authText } });
  // A row from before the list, with a public name of somebody's own.
  await add("https://push.attacker.example/ok");
  await add(`${SERVICE}/moved`);
  await add(`${SERVICE}/ok`);
  received.length = 0;
  const report = await sendToUser(store, "u1", message, vapid, { send });
  expect(report).toEqual({ delivered: 1, removed: 1, retryLater: 1 });
  expect(received.map((r) => r.path)).toEqual(["/moved", "/ok"]);
});

test("the schema refuses endpoints the server must never call", () => {
  const keys = browserKeys();
  const good: PushSubscriptionInput = {
    endpoint: `${SERVICE}/abc`,
    keys: { p256dh: keys.p256dh, auth: keys.authText },
  };
  expect(PushSubscriptionSchema.safeParse(good).success).toBe(true);
  const safari = { ...good, endpoint: "https://web.push.apple.com/a" };
  expect(PushSubscriptionSchema.safeParse(safari).success).toBe(true);
  for (const endpoint of [
    "http://fcm.googleapis.com/a",
    "https://fcm.googleapis.com:8443/a",
    "https://user@fcm.googleapis.com/a",
    "https://fcm.googleapis.com.attacker.example/a",
    "https://xfcm.googleapis.com/a",
    "https://attacker.example/fcm.googleapis.com",
    "https://127.0.0.1/a",
    "https://localhost/a",
    "https://[::1]/a",
  ]) {
    expect(PushSubscriptionSchema.safeParse({ ...good, endpoint }).success).toBe(false);
  }
});

test("routes store per user, refuse a bad body, and delete only own subscriptions", async () => {
  const keys = browserKeys();
  const store = createMemorySubscriptionStore();
  const app = pushRoutes(store, (c) => c.req.header("x-user") ?? "anonymous");
  const body = JSON.stringify({
    endpoint: `${SERVICE}/abc`,
    keys: { p256dh: keys.p256dh, auth: keys.authText },
  });
  const post = (user: string, payload: string) =>
    app.request("/subscriptions", {
      method: "POST",
      headers: { "content-type": "application/json", "x-user": user },
      body: payload,
    });
  expect((await post("u1", body)).status).toBe(204);
  expect((await post("u1", '{"endpoint":"x"}')).status).toBe(400);
  const remove = (user: string) =>
    app.request("/subscriptions", {
      method: "DELETE",
      headers: { "content-type": "application/json", "x-user": user },
      body: JSON.stringify({ endpoint: `${SERVICE}/abc` }),
    });
  await remove("u2");
  expect((await store.forUser("u1")).length).toBe(1);
  await remove("u1");
  expect((await store.forUser("u1")).length).toBe(0);
});
