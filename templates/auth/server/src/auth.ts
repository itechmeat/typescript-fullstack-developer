/**
 * Template: the configuration of Better Auth. The one place that decides how
 * users prove who they are.
 *
 * Defaults of Better Auth 1.7 that this file changes, and why:
 * 1. `requireEmailVerification`: by default a sign-up with a known address
 *    answers 422 and tells anybody who has an account.
 * 2. `revokeSessionsOnPasswordReset`: by default a thief stays signed in
 *    after the owner has reset the password.
 * 3. `disableOriginCheck: false` and `rateLimit.enabled: true`: written out
 *    because the library turns the first protection off when NODE_ENV is
 *    `test` (`bun test` sets it) and the second one on only when NODE_ENV is
 *    `production`.
 * 4. `ipAddressHeaders`: by default the limiter believes `X-Forwarded-For`,
 *    which every client can write. Our server sets its own header.
 * 5. `cookiePrefix: "__Host-app"` with `useSecureCookies: false`: the library
 *    puts `__Secure-` in front of any name when secure cookies are on, so
 *    `__Host-` is only possible with the attribute set by hand.
 * 6. `encryptOAuthTokens` and `requireEmailVerificationOnInvitation`: off by
 *    default; the first stores provider tokens as readable text.
 * 7. `password`: the library hashes with scrypt at N=16384, r=16, p=1, which
 *    is less work than the minimum OWASP names for scrypt. Bun has argon2id
 *    built in; its default (64 MiB, 2 passes) is above their minimum.
 *
 * 8. `session.additionalFields.assurance` and `hooks.before`: the library
 *    does not record how a session was made, lets the client decide whether
 *    a new password ends the other sessions, and answers a sign-out with 200
 *    when the session was not deleted (session-guards.ts).
 * 9. `onAPIError.throw`: by default the library prints refusals and unexpected
 *    errors straight to the console, past `log`.
 *
 * Mail is handed over without waiting: the answer for a known address must
 * not be slower than for an unknown one. It is best effort
 * (best-effort-mail.ts).
 *
 * SUBJECT: the name of the app, the providers, the plugins in use.
 * Reading: references/auth/overview.md, references/auth/sessions.md
 * Checked against better-auth 1.7.32 on Bun 1.5.0.
 */
import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { passkey } from "@better-auth/passkey";
import { betterAuth } from "better-auth";
import { createAuthMiddleware, isAPIError } from "better-auth/api";
import { haveIBeenPwned, organization, twoFactor } from "better-auth/plugins";

import type { AuthConfig } from "./auth-config.ts";
import { type AuthLog, authEvents, libraryLogger } from "./auth-events.ts";
import type { BestEffortMail } from "./best-effort-mail.ts";
import * as schema from "./db/auth-schema.ts";
import type { Db } from "./db/db.ts";
import { assuranceOf, guardEndpoints, PASSKEY_USER_VERIFICATION } from "./session-guards.ts";

// SUBJECT ----------------------------------------------------------------------

const APP_NAME = "Subjects app";
const COOKIE_PREFIX = "app";

// ------------------------------------------------------------------------------

/** Set by our server on every request (auth-routes.ts), never taken from the client. */
export const CLIENT_IP_HEADER = "x-client-ip";

const MINUTE = 60;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export type AuthMail =
  | { readonly kind: "verify-email" | "reset-password"; readonly to: string; readonly url: string }
  | { readonly kind: "account-exists"; readonly to: string }
  | {
      readonly kind: "invitation";
      readonly to: string;
      readonly url: string;
      readonly organizationName: string;
    };

export interface AuthDeps {
  readonly config: AuthConfig;
  readonly db: Db;
  /** The process that stops waits for `mail.settled()` before it closes the database. */
  readonly mail: BestEffortMail<AuthMail>;
  /** The `Log` of the topic observability, or `console` in a project without it. */
  readonly log: AuthLog;
  /** Asks the Pwned Passwords service about a new password. Off only without a network (tests). */
  readonly checkBreachedPasswords?: boolean;
}

/** NFKC: the same password typed on another keyboard may use other code points. */
const passwordHash = {
  hash: async (password: string) => Bun.password.hash(password.normalize("NFKC"), "argon2id"),
  verify: async ({ hash, password }: { readonly hash: string; readonly password: string }) =>
    Bun.password.verify(password.normalize("NFKC"), hash),
};

export function createAuth(deps: AuthDeps) {
  const { config, db, log } = deps;
  const onEvent = authEvents(log);

  const mail = deps.mail.hand;

  return betterAuth({
    appName: APP_NAME,
    baseURL: config.origin,
    basePath: "/api/auth",
    logger: libraryLogger(log),
    // An unexpected error reaches `onError` of the app.
    onAPIError: { throw: true },
    secrets: config.secrets,
    trustedOrigins: config.trustedOrigins,
    database: drizzleAdapter(db, { provider: "sqlite", schema }),

    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      // Long enough to be the only factor. No rules about character classes.
      minPasswordLength: 15,
      maxPasswordLength: 128,
      password: passwordHash,
      resetPasswordTokenExpiresIn: HOUR,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, url }) =>
        mail({ kind: "reset-password", to: user.email, url }),
      onPasswordReset: async ({ user }) => onEvent({ type: "password_reset", userId: user.id }),
      // The page says the same in both cases; the owner of the address learns the truth.
      onExistingUserSignUp: async ({ user }) => {
        onEvent({ type: "sign_up_for_existing_account", userId: user.id });
        mail({ kind: "account-exists", to: user.email });
      },
    },

    emailVerification: {
      sendOnSignUp: true,
      sendOnSignIn: true,
      expiresIn: HOUR,
      sendVerificationEmail: async ({ user, url }) =>
        mail({ kind: "verify-email", to: user.email, url }),
      afterEmailVerification: async (user) => onEvent({ type: "email_verified", userId: user.id }),
    },

    session: {
      expiresIn: 7 * DAY,
      updateAge: DAY,
      // How long after sign-in a passkey may be added or sessions listed without a new sign-in.
      freshAge: HOUR,
      // Written by the hook below. `input: false`: a client that sends it is refused.
      additionalFields: { assurance: { type: "string", required: false, input: false } },
      // No cookieCache: with it a revoked session keeps working until the cache expires.
    },

    // Accounts of the same address are linked only when both sides have verified it (the
    // default). `trustedProviders` skips the check of the provider's side: never set it.
    account: { encryptOAuthTokens: true },

    // SUBJECT: socialProviders: { google: { clientId, clientSecret } }

    rateLimit: {
      enabled: true,
      // One process. Two or more need `storage: "database"` or "secondary-storage".
      storage: "memory",
      customRules: {
        "/sign-in/email": { window: MINUTE, max: 5 },
        "/sign-up/email": { window: MINUTE, max: 5 },
        "/request-password-reset": { window: 5 * MINUTE, max: 3 },
        "/send-verification-email": { window: 5 * MINUTE, max: 3 },
      },
    },

    advanced: {
      disableOriginCheck: false,
      disableCSRFCheck: false,
      useSecureCookies: false,
      cookiePrefix: config.secureCookies ? `__Host-${COOKIE_PREFIX}` : COOKIE_PREFIX,
      defaultCookieAttributes: {
        httpOnly: true,
        secure: config.secureCookies,
        sameSite: "lax",
        path: "/",
      },
      ipAddress: { ipAddressHeaders: [CLIENT_IP_HEADER] },
      database: { generateId: () => Bun.randomUUIDv7() },
    },

    databaseHooks: {
      user: {
        create: { after: async (user) => onEvent({ type: "account_created", userId: user.id }) },
      },
      session: {
        create: {
          before: async (_session, context) => ({
            data: { assurance: await assuranceOf(context) },
          }),
          after: async (session) =>
            onEvent({
              type: "session_created",
              userId: session.userId,
              ip: session.ipAddress ?? "",
            }),
        },
        delete: {
          after: async (session) => onEvent({ type: "session_ended", userId: session.userId }),
        },
      },
    },

    hooks: {
      before: guardEndpoints,
      after: createAuthMiddleware(async (context) => {
        const { returned } = context.context;
        if (!context.path.startsWith("/sign-in/") || !isAPIError(returned)) return;
        onEvent({
          type: "sign_in_failed",
          ip: context.headers?.get(CLIENT_IP_HEADER) ?? "",
          code: returned.body?.code ?? String(returned.status),
        });
      }),
    },

    plugins: [
      passkey({
        rpID: config.passkeyRpId,
        rpName: APP_NAME,
        origin: [config.origin, ...config.trustedOrigins],
        authenticatorSelection: {
          residentKey: "required",
          userVerification: PASSKEY_USER_VERIFICATION,
        },
      }),
      twoFactor({ issuer: APP_NAME }),
      organization({
        requireEmailVerificationOnInvitation: true,
        sendInvitationEmail: async ({ id, email, organization: { name } }) =>
          mail({
            kind: "invitation",
            to: email,
            url: `${config.origin}/invitations/${id}`,
            organizationName: name,
          }),
      }),
      haveIBeenPwned({ enabled: deps.checkBreachedPasswords ?? true }),
    ],
  });
}

export type Auth = ReturnType<typeof createAuth>;
export type AuthSession = Auth["$Infer"]["Session"];
