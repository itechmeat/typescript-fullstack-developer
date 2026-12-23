/**
 * Template: what sign-up, sign-in, reset and sign-out must do and must never
 * reveal, through the endpoints a browser calls.
 *
 * They test our configuration, not the library: each test fails when the
 * option it is about goes back to the default of Better Auth 1.7.
 *
 * SUBJECT: add the refusals of the plugins you use.
 * Reading: references/auth/testing.md
 */
import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";

import { sql } from "drizzle-orm";
import * as z from "zod";

import { libraryLogger } from "./auth-events.ts";
import { type AuthMail, CLIENT_IP_HEADER } from "./auth.ts";
import { account, session } from "./db/auth-schema.ts";
import { type AuthFixture, cookiesOf, createAuthFixture } from "./test/auth-fixture.ts";

let fixture: AuthFixture;
beforeEach(() => {
  fixture = createAuthFixture();
});
afterEach(() => fixture.dispose());

const ada = { name: "Ada", email: "ada@app.test", password: "correct horse battery" };

const lastMail = (kind: AuthMail["kind"]): AuthMail | undefined =>
  fixture.mails.findLast((mail) => mail.kind === kind);

function linkIn(mail: AuthMail | undefined): string {
  if (mail === undefined || !("url" in mail)) throw new Error("no mail with a link was sent");
  return mail.url;
}

const signIn = (body: object = ada): Promise<Response> =>
  fixture.post("/api/auth/sign-in/email", body);

async function whoAmI(cookie: string): Promise<unknown> {
  const response = await fixture.app.request("/api/session", { headers: { Cookie: cookie } });
  expect(response.status).toBe(200);
  return response.json();
}

async function signUpAndVerify(): Promise<void> {
  expect((await fixture.post("/api/auth/sign-up/email", ada)).status).toBe(200);
  await fixture.app.request(linkIn(lastMail("verify-email")));
}

const SIGNED_OUT = { user: null, memberships: [], assurance: "one-factor" };

test("sign up, verify, sign in, sign out: the session exists only in between", async () => {
  expect((await fixture.post("/api/auth/sign-up/email", ada)).status).toBe(200);
  expect((await signIn()).status).toBe(403);

  await fixture.app.request(linkIn(lastMail("verify-email")));
  const signedIn = await signIn();
  expect(signedIn.status).toBe(200);
  const cookie = cookiesOf(signedIn);
  expect(await whoAmI(cookie)).toMatchObject({ user: { name: "Ada", email: ada.email } });

  const out = await fixture.post("/api/auth/sign-out", {}, { Cookie: cookie });
  expect(out.status).toBe(200);
  // The old cookie, sent again by somebody who copied it, is worth nothing.
  expect(await whoAmI(cookie)).toEqual(SIGNED_OUT);
  expect(fixture.db.select().from(session).all()).toEqual([]);
});

test("the session cookie has every flag and the __Host- prefix", async () => {
  await signUpAndVerify();
  const [cookie = ""] = (await signIn()).headers.getSetCookie();
  expect(cookie).toStartWith("__Host-app.session_token=");
  const flags = cookie.split("; ").slice(1);
  // No Domain among them: the cookie stays on this host.
  expect(flags.toSorted()).toEqual([
    "HttpOnly",
    "Max-Age=604800",
    "Path=/",
    "SameSite=Lax",
    "Secure",
  ]);
});

test("the stored password is an argon2id hash", async () => {
  await signUpAndVerify();
  const [row] = fixture.db.select().from(account).all();
  expect(row?.password).toStartWith("$argon2id$");
  expect((await signIn({ ...ada, password: `${ada.password}s` })).status).toBe(401);
});

test("sign-up does not tell that an address is taken; its owner gets a mail", async () => {
  const fresh = await fixture.post("/api/auth/sign-up/email", ada);
  const again = await fixture.post("/api/auth/sign-up/email", { ...ada, name: "Eve" });
  expect(again.status).toBe(fresh.status);
  const shapeOf = async (response: Response) => {
    const body = z.looseObject({ user: z.looseObject({}) }).parse(await response.json());
    return [Object.keys(body), Object.keys(body.user)];
  };
  expect(await shapeOf(again)).toEqual(await shapeOf(fresh));
  expect(lastMail("account-exists")).toEqual({ kind: "account-exists", to: ada.email });
});

test("sign-in and reset answer the same for a known and an unknown address", async () => {
  await signUpAndVerify();
  const unknown = "nobody@app.test";
  const answer = async (response: Response) => [response.status, await response.text()];

  expect(await answer(await signIn({ ...ada, password: "wrong horse battery" }))).toEqual(
    await answer(await signIn({ ...ada, email: unknown })),
  );
  const reset = (email: string) => fixture.post("/api/auth/request-password-reset", { email });
  expect(await answer(await reset(ada.email))).toEqual(await answer(await reset(unknown)));
  expect(fixture.mails.filter((mail) => mail.to === unknown)).toEqual([]);
});

test("a password reset ends every session, and its link works once", async () => {
  await signUpAndVerify();
  const stolen = cookiesOf(await signIn());
  await fixture.post("/api/auth/request-password-reset", { email: ada.email });
  const token = new URL(linkIn(lastMail("reset-password"))).pathname.split("/").at(-1);
  const reset = () =>
    fixture.post("/api/auth/reset-password", { token, newPassword: "a brand new password" });

  expect((await reset()).status).toBe(200);
  expect(await whoAmI(stolen)).toEqual(SIGNED_OUT);
  expect((await reset()).status).toBe(400);
  expect((await signIn()).status).toBe(401);
});

test("another site can neither call the endpoints nor receive a redirect", async () => {
  await signUpAndVerify();
  const cookie = cookiesOf(await signIn());
  const forged = await fixture.post(
    "/api/auth/sign-out",
    {},
    { Cookie: cookie, Origin: "https://evil.test" },
  );
  expect(forged.status).toBe(403);
  expect(await whoAmI(cookie)).toMatchObject({ user: { name: "Ada" } });

  const redirect = await fixture.post("/api/auth/request-password-reset", {
    email: ada.email,
    redirectTo: "https://evil.test/reset",
  });
  expect(redirect.status).toBe(403);
});

test("guessing is limited, and a header of the client does not reset the count", async () => {
  await signUpAndVerify();
  const statuses: number[] = [];
  for (let i = 0; i < 6; i++) {
    const response = await fixture.post(
      "/api/auth/sign-in/email",
      { ...ada, password: "wrong horse battery" },
      { "X-Forwarded-For": `198.51.100.${i}`, [CLIENT_IP_HEADER]: `198.51.100.${i}` },
    );
    statuses.push(response.status);
  }
  expect(statuses).toEqual([401, 401, 401, 401, 401, 429]);
});

test("a session is extended for the browser too, not only in the database", async () => {
  const user = await fixture.userIn();
  const age = 2 * 24 * 60 * 60 * 1000;
  const [row] = fixture.db.select().from(session).all();
  if (row === undefined) throw new Error("no session");
  fixture.db
    .update(session)
    .set({ expiresAt: new Date(row.expiresAt.getTime() - age) })
    .run();
  const response = await fixture.app.request("/api/session", { headers: user.headers });
  expect(response.headers.get("Set-Cookie")).toContain("Max-Age=604800");
  expect(response.headers.get("Cache-Control")).toBe("no-store");
});

test("the log names what happened and holds no address, password or token", async () => {
  await signUpAndVerify();
  const cookie = cookiesOf(await signIn());
  await signIn({ ...ada, password: "wrong horse battery" });
  await fixture.post("/api/auth/sign-out", {}, { Cookie: cookie });
  const events = fixture.lines.filter(({ event }) => event === "auth.event");
  expect(events.map(({ fields }) => fields?.["type"])).toEqual([
    "account_created",
    "email_verified",
    "session_created",
    "sign_in_failed",
    "session_ended",
  ]);
  // The library reports the wrong password through the same log.
  expect(fixture.lines.map(({ event }) => event)).toContain("auth.library");
  const text = JSON.stringify(fixture.lines);
  for (const secret of [ada.email, ada.password, cookie.split("=")[1] ?? ""])
    expect(text).not.toContain(secret);
});

test("the headers and the limit of the body stand in front of the library", async () => {
  const tooLong = { ...ada, name: "x".repeat(1024 * 1024) };
  const response = await fixture.post("/api/auth/sign-up/email", tooLong);
  expect(response.status).toBe(413);
  expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
});

test("an unexpected error of the library reaches the error handler of the app", async () => {
  const printed = spyOn(console, "error").mockImplementation(() => {});
  fixture.db.run(sql`ALTER TABLE user RENAME TO away`);
  const response = await signIn();
  const lines = printed.mock.calls.map(([line]) => String(line));
  printed.mockRestore();
  expect(response.status).toBe(500);
  expect(await response.json()).toMatchObject({ error: { code: "internal" } });
  // The library prints nothing. `onError` prints a line of its own until the request event replaces it.
  expect(lines.filter((line) => !line.startsWith("unhandled error on"))).toEqual([]);
});

test("a mail that fails leaves its cause in the log and the answer as it was", async () => {
  const refused = new Error("the mail service refused");
  fixture.dispose();
  fixture = createAuthFixture({ sendMail: () => Promise.reject(refused) });
  const response = await fixture.post("/api/auth/sign-up/email", ada);
  expect(response.status).toBe(200);
  expect(fixture.lines).toContainEqual({
    event: "auth.mail_failed",
    fields: { mail: "verify-email" },
    thrown: refused,
  });
});

test("what the library passes beside its message and an error is dropped", () => {
  const written: unknown[] = [];
  const write = (...line: readonly unknown[]): void => void written.push(line);
  const { log } = libraryLogger({ info: write, warn: write, error: write });
  const thrown = new Error("callback failed");
  log?.("error", "State mismatch", { state: "s3cret" });
  log?.("error", "OAuth callback", { state: "s3cret" }, thrown);
  expect(written).toEqual([
    ["auth.library", { message: "State mismatch" }],
    ["auth.library", { message: "OAuth callback" }, thrown],
  ]);
});
