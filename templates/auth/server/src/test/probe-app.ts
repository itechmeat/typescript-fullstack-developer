/**
 * Template: the application for scripts/auth/auth-probe.ts, on a throwaway
 * database with one verified user.
 *
 *   bun <skill>/scripts/auth/auth-probe.ts src/test/probe-app.ts \
 *     --origin https://app.test --user "probe@app.test:correct horse battery" \
 *     --public "GET /api/session"
 *
 * The probe lists every route that answers without a session. Name the ones
 * that are meant to with `--public`; a route it reports and you did not
 * expect has no check.
 *
 * SUBJECT: nothing. Reading: references/auth/testing.md
 */
import { createAuthFixture } from "./auth-fixture.ts";

const fixture = createAuthFixture();
const user = { name: "Probe", email: "probe@app.test", password: "correct horse battery" };

await fixture.post("/api/auth/sign-up/email", user);
const mail = fixture.mails.find((item) => item.kind === "verify-email");
if (mail === undefined || !("url" in mail)) throw new Error("no verification mail");
await fixture.app.request(mail.url);

export default fixture.app;
