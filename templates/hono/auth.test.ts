/**
 * Template: which tokens the bearer middleware accepts. Each refused token
 * differs from the good one in a single claim or in its key, so a check
 * that is lost turns one case red.
 *
 * How to adapt: change the claims together with the SUBJECT block of auth.ts.
 *
 * Reading: references/hono/security.md
 */
import { expect, test } from "bun:test";

import { Hono } from "hono";
import { sign } from "hono/jwt";

import { type AuthOptions, requireUser } from "./auth.ts";
import { onError } from "./errors.ts";

const options: AuthOptions = {
  secret: "test-secret-test-secret-test-secret!",
  issuer: "test",
  audience: "api",
};
const now = Math.floor(Date.now() / 1000);
const good = { sub: "u1", role: "reader", iss: "test", aud: "api", iat: now, exp: now + 60 };
const { exp: _exp, ...endless } = good;

const app = new Hono().get("/", requireUser(options), (c) => c.json(c.var.user, 200));
app.onError(onError);

const statusFor = async (
  claims: Record<string, unknown>,
  key = options.secret,
  scheme = "Bearer",
) =>
  (await app.request("/", { headers: { Authorization: `${scheme} ${await sign(claims, key)}` } }))
    .status;

test("a good token passes, whatever the case of the scheme", async () => {
  expect(await statusFor(good)).toBe(200);
  expect(await statusFor(good, options.secret, "bearer")).toBe(200);
});

test("an issuer whose clock is a little ahead is accepted", async () => {
  expect(await statusFor({ ...good, iat: now + 5 })).toBe(200);
});

test("a token signed with another key is refused", async () => {
  expect(await statusFor(good, "another-secret-another-secret-another")).toBe(401);
});

test.each([
  ["no exp", endless],
  ["an exp in the past", { ...good, exp: now - 1 }],
  ["another issuer", { ...good, iss: "other" }],
  ["another audience", { ...good, aud: "other" }],
  ["an unknown role", { ...good, role: "root" }],
])("a token with %s is refused", async (_name, claims) => {
  expect(await statusFor(claims)).toBe(401);
});
