/**
 * Template: the one end-to-end journey of authentication. The built front
 * end, the real API, a real database and a real browser: a user signs in
 * with a password, adds a passkey, signs out and comes back with the
 * passkey.
 *
 * It proves what no other test can: that the cookie of the server is one a
 * browser accepts, returns and forgets, on the origin of the page, and that
 * the domain of the passkeys fits. Everything else about sign-in has a
 * faster test (auth.test.ts).
 *
 *   WEB_DIST=../web/dist bun run test:journey
 *
 * The passkey device is the virtual authenticator of Chromium, so nobody
 * touches a key. The file name does not end in .test.ts: `bun test` without
 * a path does not start a browser.
 *
 * SUBJECT: the path of the build and the private page.
 * Reading: references/auth/testing.md
 * Checked with Playwright 1.66.1 and Chromium on Bun 1.5.0.
 */
import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";

import { type Browser, chromium, type Page } from "playwright";

import { type AuthFixture, createAuthFixture } from "../src/test/auth-fixture.ts";

// SUBJECT ----------------------------------------------------------------------

const DIST = resolve(process.env.WEB_DIST ?? "../web/dist");
const PRIVATE_PAGE = "/security";
const PRIVATE_HEADING = "Security";
const STEP_TIMEOUT_MS = 5000;

// ------------------------------------------------------------------------------

const KIM = { name: "Kim", email: "kim@app.test", password: "correct horse battery" };

let fixture: AuthFixture | undefined;
let server: Bun.Server<undefined> | undefined;
let browser: Browser | undefined;

beforeAll(async () => {
  if (!existsSync(join(DIST, "index.html")))
    throw new Error(`no build at ${DIST}: build the front end or set WEB_DIST`);
  // One origin for the page and the API, as in production.
  const running = Bun.serve({
    port: 0,
    hostname: "localhost",
    fetch: async (request) => {
      const { pathname } = new URL(request.url);
      if (pathname.startsWith("/api/")) return ready.app.fetch(request);
      const file = Bun.file(join(DIST, pathname));
      return new Response((await file.exists()) ? file : Bun.file(join(DIST, "index.html")));
    },
  });
  const ready = createAuthFixture({ origin: `http://localhost:${running.port}` });
  fixture = ready;
  server = running;

  await ready.post("/api/auth/sign-up/email", KIM);
  const mail = ready.mails.find((item) => item.kind === "verify-email");
  if (mail === undefined || !("url" in mail)) throw new Error("no verification mail");
  await ready.app.request(mail.url);
  browser = await chromium.launch();
});

afterAll(async () => {
  await browser?.close();
  await server?.stop(true);
  fixture?.dispose();
});

async function openDevice(): Promise<Page> {
  if (browser === undefined || server === undefined) throw new Error("not started");
  const context = await browser.newContext({ baseURL: `http://localhost:${server.port}` });
  const page = await context.newPage();
  // A step that is stuck fails under its own name, not as a timeout of the whole test.
  page.setDefaultTimeout(STEP_TIMEOUT_MS);
  // The device confirms every request by itself. It would take the offer in the email field and
  // sign in before anybody has pressed the button, so this browser makes no such offer.
  await page.addInitScript(
    "if (window.PublicKeyCredential) PublicKeyCredential.isConditionalMediationAvailable = async () => false;",
  );
  const devtools = await context.newCDPSession(page);
  await devtools.send("WebAuthn.enable");
  await devtools.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  return page;
}

test("password, then a passkey: in, out and in again", async () => {
  const page = await openDevice();
  const heading = page.getByRole("heading", { name: PRIVATE_HEADING, level: 1 });
  const signInHeading = page.getByRole("heading", { name: "Sign in", level: 1 });

  // A private address leads to the sign-in page and back to itself.
  await page.goto(PRIVATE_PAGE);
  await page.getByLabel("Email").fill(KIM.email);
  await page.getByLabel("Password").fill(KIM.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await heading.waitFor();

  // The browser keeps the session, and no script of the page can read it.
  await page.reload();
  await heading.waitFor();
  expect(await page.evaluate("document.cookie")).toBe("");
  const [cookie] = await page.context().cookies();
  expect(cookie).toMatchObject({ httpOnly: true, sameSite: "Lax" });

  await page.getByRole("button", { name: "Add a passkey" }).click();
  await page.getByText("Passkey added.").waitFor();

  await page.getByRole("button", { name: "Sign out" }).click();
  await signInHeading.waitFor();
  const offered = page.waitForResponse((answer) =>
    answer.url().includes("generate-authenticate-options"),
  );
  await page.goto(PRIVATE_PAGE);
  await signInHeading.waitFor();
  // The page starts its offer in the email field first; a click before it sometimes signs nobody in.
  await offered;

  await page.getByRole("button", { name: "Sign in with a passkey" }).click();
  await heading.waitFor();
  expect(new URL(page.url()).pathname).toBe(PRIVATE_PAGE);
});
