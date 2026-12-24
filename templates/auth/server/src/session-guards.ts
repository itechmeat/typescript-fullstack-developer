/**
 * Template: what the server enforces around the endpoints of Better Auth.
 *
 * The page asks for these things too, but a rule that only the page follows
 * is no rule: another client leaves the field out.
 *
 * 1. `assuranceOf`: a session is marked `two-factor` when it was made by a
 *    sign-in that proved two factors: a code after the password, or a
 *    passkey with user verification. The account having a second factor is
 *    not evidence about this session: it may be older than the enrolment,
 *    or come from a trusted device or a social provider. Confirming the
 *    enrolment is not evidence either: it happens inside an old session.
 * 2. `requireSecondFactor`: endpoints of the library that give or take
 *    rights, or weaken the second factor, need such a session.
 * 3. A change of the password ends the other sessions, whatever the body says.
 * 4. A sign-out answers 200 only when the session is gone from the store.
 *    The library catches a failed deletion, clears the cookie and answers
 *    200, and a copy of the cookie goes on working. Here the cookie stays
 *    when the deletion failed, so that the user can try again.
 *    `SESSION_NOT_ENDED`: the row is still there. `SIGN_OUT_UNKNOWN`: the
 *    store did not answer. The library then finds no session any more and
 *    returns no logout address of a provider; a project that uses those
 *    asks for the address before the sign-out.
 *
 * Our own dangerous routes ask the policy (policy.ts), not this file.
 *
 * SUBJECT: the endpoints that need a second factor.
 * Reading: references/auth/passkeys-and-two-factor.md, references/auth/sessions.md
 * Checked against better-auth 1.7.32.
 */
import { APIError, createAuthMiddleware, getSessionFromCtx } from "better-auth/api";

import type { Assurance } from "./policy.ts";

// SUBJECT ----------------------------------------------------------------------

/** They give or take rights: always. */
const NEEDS_SECOND_FACTOR: ReadonlySet<string> = new Set([
  "/organization/delete",
  "/organization/invite-member",
  "/organization/remove-member",
  "/organization/update-member-role",
]);
/**
 * They change how the user signs in, or show the secret of the codes: when the account has a
 * second factor already, an authenticator app or a passkey.
 */
const NEEDS_IT_WHEN_ENROLLED: ReadonlySet<string> = new Set([
  "/two-factor/enable",
  "/two-factor/disable",
  "/two-factor/generate-backup-codes",
  "/two-factor/get-totp-uri",
  "/passkey/generate-register-options",
  "/passkey/verify-registration",
  "/passkey/update-passkey",
  "/passkey/delete-passkey",
]);

// ------------------------------------------------------------------------------

/** auth.ts gives it to the plugin. With less, a passkey is one factor and rule 1 is wrong. */
export const PASSKEY_USER_VERIFICATION = "required";

const PASSKEY_SIGN_IN = "/passkey/verify-authentication";
/** Without `/two-factor/verify-otp`: a code by mail is no second factor where a mail resets the password. */
const CODE_CHECKS: ReadonlySet<string> = new Set([
  "/two-factor/verify-totp",
  "/two-factor/verify-backup-code",
]);

type Context = Parameters<Parameters<typeof createAuthMiddleware>[0]>[0];

export const isTwoFactor = (value: unknown): value is "two-factor" => value === "two-factor";

/** What the endpoint that creates a session has proved. For `databaseHooks.session.create.before`. */
export async function assuranceOf(context: Context | null | undefined): Promise<Assurance> {
  // A session that is made without a request, for example by a script.
  if (context === null || context === undefined) return "one-factor";
  if (context.path === PASSKEY_SIGN_IN) return "two-factor";
  if (!CODE_CHECKS.has(context.path)) return "one-factor";
  // The same endpoint confirms an enrolment. Then there is a session already.
  return (await getSessionFromCtx(context)) === null ? "two-factor" : "one-factor";
}

/** `twoFactorEnabled` speaks of the app only: an account with a passkey alone has a second factor too. */
async function isEnrolled(
  context: Context,
  user: { readonly id: string; readonly [field: string]: unknown },
): Promise<boolean> {
  if (user["twoFactorEnabled"] === true) return true;
  const where = [{ field: "userId", value: user.id }];
  return (await context.context.adapter.count({ model: "passkey", where })) > 0;
}

async function requireSecondFactor(context: Context): Promise<void> {
  const always = NEEDS_SECOND_FACTOR.has(context.path);
  if (!always && !NEEDS_IT_WHEN_ENROLLED.has(context.path)) return;
  const current = await getSessionFromCtx(context);
  // Without a session the endpoint itself refuses.
  if (current === null || isTwoFactor(current.session["assurance"])) return;
  if (!always && !(await isEnrolled(context, current.user))) return;
  throw new APIError("FORBIDDEN", {
    code: "TWO_FACTOR_REQUIRED",
    message: "Sign in again with a second factor to do this",
  });
}

/** Ends the session before the library looks at it, and refuses to claim more than is known. */
async function endSession(context: Context): Promise<void> {
  const { authCookies, internalAdapter, logger, secret } = context.context;
  const token = await context.getSignedCookie(authCookies.sessionToken.name, secret);
  if (typeof token !== "string") return;
  try {
    await internalAdapter.deleteSession(token);
  } catch (error) {
    logger.error("The session was not deleted", error);
  }
  const left = await internalAdapter.findSession(token).catch((error: unknown) => {
    logger.error("The session store does not answer", error);
    throw new APIError("SERVICE_UNAVAILABLE", {
      code: "SIGN_OUT_UNKNOWN",
      message: "The session may still be valid",
    });
  });
  if (left !== null)
    throw new APIError("INTERNAL_SERVER_ERROR", {
      code: "SESSION_NOT_ENDED",
      message: "The session is still valid",
    });
}

/** For `hooks.before`. */
export const guardEndpoints = createAuthMiddleware(async (context) => {
  await requireSecondFactor(context);
  if (context.path === "/sign-out") await endSession(context);
  if (context.path !== "/change-password") return undefined;
  const body: unknown = context.body;
  return typeof body === "object" && body !== null
    ? { context: { body: { ...body, revokeOtherSessions: true } } }
    : undefined;
});
