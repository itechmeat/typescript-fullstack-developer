/**
 * Template: what the server enforces, tried by a client that does not help.
 *
 * G1  a dangerous action needs a session that has proved two factors. An
 *     administrator with a second factor in the account is refused when the
 *     session does not have it: one from before the enrolment, the one that
 *     confirmed the enrolment, one from a trusted device.
 * G2  a passkey counts as two factors, and one that has not verified the
 *     user does not sign in.
 * G3  a client cannot write the assurance itself.
 * G4  a new password ends the other sessions, also when the body does not
 *     ask for it or asks for the opposite.
 * G5  a sign-out that did not reach the session store is never a success.
 * G6  a write that belongs to another user changes nothing.
 *
 * G7  a step that asks for a fresh session refuses an old one, and one whose
 *     age is not known.
 *
 * SUBJECT: add the ways to sign in that the project switches on.
 * Reading: references/auth/testing.md
 */
import { afterEach, beforeEach, expect, test } from "bun:test";

import { sql } from "drizzle-orm";
import { Hono } from "hono";
import * as z from "zod";

import { passkey, session, user } from "./db/auth-schema.ts";
import { onError } from "./errors.ts";
import { EXPECTED_USER_HEADER, requireFreshSession, requireSession } from "./require-session.ts";
import { type AuthFixture, cookiesOf, createAuthFixture, ORIGIN } from "./test/auth-fixture.ts";
import { softwarePasskey, totpCode } from "./test/authenticators.ts";

let fixture: AuthFixture;
beforeEach(() => {
  fixture = createAuthFixture();
});
afterEach(() => fixture.dispose());

const ada = { name: "Ada", email: "ada@app.test", password: "correct horse battery" };
const signIn = (): Promise<Response> => fixture.post("/api/auth/sign-in/email", ada);
const as = (cookie: string) => ({ Cookie: cookie });
const codeOf = async (response: Response): Promise<unknown> => {
  const body: unknown = await response.json();
  return z
    .object({ code: z.string() })
    .or(z.object({ error: z.object({ code: z.string() }) }))
    .transform((found) => ("error" in found ? found.error.code : found.code))
    .parse(body);
};

/** Ada, an owner with a document, signed in with the password alone. */
async function owner(): Promise<{ cookie: string; url: string }> {
  await fixture.post("/api/auth/sign-up/email", ada);
  fixture.db.update(user).set({ emailVerified: true }).run();
  const cookie = cookiesOf(await signIn());
  const created = await fixture.post(
    "/api/auth/organization/create",
    { name: "A", slug: "a" },
    as(cookie),
  );
  const { id } = z.object({ id: z.string() }).parse(await created.json());
  const documents = `/api/organizations/${id}/documents`;
  const document = await fixture.post(documents, { title: "Plan" }, as(cookie));
  return {
    cookie,
    url: `${documents}/${z.object({ id: z.string() }).parse(await document.json()).id}`,
  };
}

const remove = async (url: string, cookie: string): Promise<[number, unknown]> => {
  const response = await fixture.app.request(url, {
    method: "DELETE",
    headers: { Origin: ORIGIN, Cookie: cookie },
  });
  return [response.status, response.status === 204 ? null : await codeOf(response)];
};
const REFUSED: [number, unknown] = [403, "two_factor_required"];

/** Confirms an authenticator app. Returns its address and the cookie of the session that did it. */
async function enrol(cookie: string): Promise<{ uri: string; cookie: string }> {
  const enabled = await fixture.post(
    "/api/auth/two-factor/enable",
    { password: ada.password },
    as(cookie),
  );
  const { totpURI } = z.object({ totpURI: z.string() }).parse(await enabled.json());
  const confirmed = await fixture.post(
    "/api/auth/two-factor/verify-totp",
    { code: totpCode(totpURI) },
    as(cookie),
  );
  expect(confirmed.status).toBe(200);
  return { uri: totpURI, cookie: cookiesOf(confirmed) };
}

/** Password, then the code. */
async function signInWithCode(uri: string, body: object = {}): Promise<Response> {
  const challenge = cookiesOf(await signIn());
  return fixture.post(
    "/api/auth/two-factor/verify-totp",
    { code: totpCode(uri), ...body },
    as(challenge),
  );
}

test("G1: enrolment is no evidence about a session, a code at the sign-in is", async () => {
  const { cookie: before, url } = await owner();
  const second = cookiesOf(await signIn());
  expect(await remove(url, before)).toEqual(REFUSED);

  const { uri, cookie: confirming } = await enrol(before);
  expect(fixture.db.select().from(user).get()?.twoFactorEnabled).toBe(true);
  // Older than the enrolment, and the session that has just confirmed it.
  expect(await remove(url, second)).toEqual(REFUSED);
  expect(await remove(url, confirming)).toEqual(REFUSED);

  expect(await remove(url, cookiesOf(await signInWithCode(uri)))).toEqual([204, null]);
});

test("G1: a device that is trusted to skip the code gives a session without the evidence", async () => {
  const { cookie, url } = await owner();
  const { uri } = await enrol(cookie);
  const trusted = cookiesOf(await signInWithCode(uri, { trustDevice: true }));
  const later = await fixture.post("/api/auth/sign-in/email", ada, as(trusted));
  expect(await later.json()).not.toHaveProperty("twoFactorRedirect");
  expect(await remove(url, cookiesOf(later))).toEqual(REFUSED);
});

test("G1: rights and the second factor itself are not changed without it", async () => {
  const { cookie } = await owner();
  const invite = { email: "eve@app.test", role: "admin" };
  const path = "/api/auth/organization/invite-member";
  const active = z.object({ id: z.string() });
  const list = await fixture.app.request("/api/auth/organization/list", { headers: as(cookie) });
  const [organization] = z.array(active).parse(await list.json());
  const send = (with_: string) =>
    fixture.post(path, { ...invite, organizationId: organization?.id }, as(with_));
  expect(await codeOf(await send(cookie))).toBe("TWO_FACTOR_REQUIRED");

  const { uri, cookie: confirming } = await enrol(cookie);
  const disable = (with_: string) =>
    fixture.post("/api/auth/two-factor/disable", { password: ada.password }, as(with_));
  expect(await codeOf(await disable(confirming))).toBe("TWO_FACTOR_REQUIRED");

  const strong = cookiesOf(await signInWithCode(uri));
  expect((await send(strong)).status).toBe(200);
  expect((await disable(strong)).status).toBe(200);
});

test("G1: a session without the evidence cannot read the secret that makes the codes", async () => {
  const { cookie } = await owner();
  const { uri, cookie: confirming } = await enrol(cookie);
  const read = (with_: string) =>
    fixture.post("/api/auth/two-factor/get-totp-uri", { password: ada.password }, as(with_));
  // With the secret, the password alone would be enough for a session with both factors.
  expect(await codeOf(await read(confirming))).toBe("TWO_FACTOR_REQUIRED");
  expect((await read(cookiesOf(await signInWithCode(uri)))).status).toBe(200);
});

test("G2: a passkey is two factors, and only one that has verified the user signs in", async () => {
  const { url } = await owner();
  const key = softwarePasskey(ORIGIN);
  const userId = fixture.db.select().from(user).get()?.id ?? "";
  fixture.db
    .insert(passkey)
    .values({ id: "p1", userId, ...key.row })
    .run();

  const signInWithPasskey = async (userVerified: boolean): Promise<Response> => {
    const options = await fixture.app.request("/api/auth/passkey/generate-authenticate-options");
    const { challenge } = z.object({ challenge: z.string() }).parse(await options.json());
    const response = key.assertion(challenge, { userVerified });
    return fixture.post(
      "/api/auth/passkey/verify-authentication",
      { response },
      as(cookiesOf(options)),
    );
  };
  const sessions = () => fixture.db.select().from(session).all().length;
  const count = sessions();
  expect((await signInWithPasskey(false)).status).toBe(400);
  expect(sessions()).toBe(count);

  const verified = await signInWithPasskey(true);
  expect(verified.status).toBe(200);
  expect(await remove(url, cookiesOf(verified))).toEqual([204, null]);
});

test("G2: a password session cannot add a factor of its own to an account with a passkey", async () => {
  const { cookie } = await owner();
  const optionsPath = "/api/auth/passkey/generate-register-options";
  const options = (with_: string) => fixture.app.request(optionsPath, { headers: as(with_) });
  // The first factor of an account can only be added by a session with one.
  expect((await options(cookie)).status).toBe(200);

  const userId = fixture.db.select().from(user).get()?.id ?? "";
  const key = softwarePasskey(ORIGIN);
  fixture.db
    .insert(passkey)
    .values({ id: "p1", userId, ...key.row })
    .run();
  expect(await codeOf(await options(cookie))).toBe("TWO_FACTOR_REQUIRED");
  const attempts: readonly (readonly [string, object])[] = [
    ["passkey/verify-registration", { response: {} }],
    ["passkey/delete-passkey", { id: "p1" }],
    ["passkey/update-passkey", { id: "p1", name: "Mine" }],
    ["two-factor/enable", { password: ada.password }],
  ];
  for (const [path, body] of attempts) {
    const refused = await fixture.post(`/api/auth/${path}`, body, as(cookie));
    expect([path, refused.status, await codeOf(refused)]).toEqual([
      path,
      403,
      "TWO_FACTOR_REQUIRED",
    ]);
  }
  expect(fixture.db.select().from(passkey).all()).toHaveLength(1);
});

test("G3: the assurance is not a field that a client may write", async () => {
  const { cookie, url } = await owner();
  const written = await fixture.post(
    "/api/auth/update-session",
    { assurance: "two-factor" },
    as(cookie),
  );
  expect(written.status).toBe(400);
  expect(await remove(url, cookie)).toEqual(REFUSED);
});

test.each([{}, { revokeOtherSessions: false }])(
  "G4: a new password ends the other sessions, whatever the body says: %o",
  async (extra) => {
    const { cookie } = await owner();
    const other = cookiesOf(await signIn());
    const changed = await fixture.post(
      "/api/auth/change-password",
      { currentPassword: ada.password, newPassword: "a brand new password", ...extra },
      as(cookie),
    );
    expect(changed.status).toBe(200);
    const who = async (value: string): Promise<unknown> =>
      (await fixture.app.request("/api/session", { headers: as(value) })).json();
    expect(await who(other)).toMatchObject({ user: null });
    expect(await who(cookiesOf(changed))).toMatchObject({ user: { name: "Ada" } });
  },
);

test("G5: a sign-out that did not end the session says so, and works when tried again", async () => {
  const { cookie } = await owner();
  const signOut = () => fixture.post("/api/auth/sign-out", {}, as(cookie));
  const rows = () => fixture.db.select().from(session).all().length;

  fixture.db.run(
    sql`CREATE TRIGGER broken BEFORE DELETE ON session BEGIN SELECT RAISE(ABORT, 'disk'); END`,
  );
  const kept = await signOut();
  expect([kept.status, await codeOf(kept)]).toEqual([500, "SESSION_NOT_ENDED"]);
  // The browser keeps the cookie: without it nobody could try again.
  expect(kept.headers.getSetCookie()).toEqual([]);
  fixture.db.run(sql`DROP TRIGGER broken`);

  fixture.db.run(sql`ALTER TABLE session RENAME TO away`);
  const unknown = await signOut();
  expect([unknown.status, await codeOf(unknown)]).toEqual([503, "SIGN_OUT_UNKNOWN"]);
  expect(unknown.headers.getSetCookie()).toEqual([]);
  fixture.db.run(sql`ALTER TABLE away RENAME TO session`);

  expect(rows()).toBe(1);
  expect((await signOut()).status).toBe(200);
  expect(rows()).toBe(0);
});

test("G6: a stored write of one user is refused under the session of another", async () => {
  const organizationId = fixture.organization("Shared");
  const writer = await fixture.userIn({ [organizationId]: "member" });
  const other = await fixture.userIn({ [organizationId]: "member" });
  const path = `/api/organizations/${organizationId}/documents`;
  const send = (headers: Readonly<Record<string, string>>) =>
    fixture.post(path, { title: "Mine" }, { ...headers, [EXPECTED_USER_HEADER]: writer.id });

  const refused = await send(other.headers);
  expect([refused.status, await codeOf(refused)]).toEqual([403, "other_user"]);
  const list = await fixture.app.request(path, { headers: writer.headers });
  expect(await list.json()).toEqual({ documents: [] });
  expect((await send(writer.headers)).status).toBe(201);
});

test("G7: a dangerous step asks for a sign-in of the last hour", async () => {
  const { headers } = await fixture.userIn();
  const hour = 60 * 60 * 1000;
  const app = new Hono().get(
    "/",
    requireSession(fixture.auth, fixture.db),
    requireFreshSession(hour),
    (c) => c.json({ done: true }),
  );
  app.onError(onError);
  const statusAtAge = async (age: number): Promise<number> => {
    fixture.db
      .update(session)
      .set({ createdAt: new Date(Date.now() - age) })
      .run();
    return (await app.request("/", { headers })).status;
  };
  expect(await statusAtAge(hour / 2)).toBe(200);
  // The clock of the server that signed the user in was half a minute ahead.
  expect(await statusAtAge(-30_000)).toBe(200);
  expect(await statusAtAge(2 * hour)).toBe(403);
  expect(await statusAtAge(-24 * hour)).toBe(403);
});
