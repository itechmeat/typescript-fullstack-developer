/**
 * Template: what authentication writes to the log, and nothing more.
 *
 * The type is the rule. An event has no field for a password, a token, a
 * cookie, a link from a mail or an email address, so none of them can be
 * logged by mistake. `userId` finds the account; the address is not needed.
 *
 * `AuthLog` is what `createAuth` asks for. The `Log` of the topic
 * observability fits, and so does `console` in a project without it. The
 * lines of Better Auth itself take the same way out, so the log has one
 * format and one redaction.
 *
 * SUBJECT: nothing.
 * Reading: references/auth/secrets-and-logging.md
 */
import type { BetterAuthOptions } from "better-auth";

type Fields = { readonly [key: string]: string | undefined };

export interface AuthLog {
  readonly info: (event: string, fields?: Fields) => void;
  readonly warn: (event: string, fields?: Fields, thrown?: unknown) => void;
  readonly error: (event: string, fields?: Fields, thrown?: unknown) => void;
}

export type AuthEventType =
  | "account_created"
  | "email_verified"
  | "password_reset"
  | "session_created"
  | "session_ended"
  | "sign_in_failed"
  | "sign_up_for_existing_account";

export interface AuthEvent {
  readonly type: AuthEventType;
  readonly userId?: string;
  readonly ip?: string;
  /** A code of the library, such as INVALID_EMAIL_OR_PASSWORD. Never a message with input in it. */
  readonly code?: string;
}

export const authEvents =
  (log: AuthLog) =>
  (event: AuthEvent): void =>
    log.info("auth.event", { ...event });

/**
 * The option `logger` of Better Auth. The library calls a wrong password an
 * error; ours is a line with a thrown error in it. Of the other arguments
 * nothing is written: a failed callback of a provider passes its `state`.
 * The error can hold it too, in `details`: `console` prints that.
 */
export const libraryLogger = (log: AuthLog): NonNullable<BetterAuthOptions["logger"]> => ({
  level: "warn",
  log: (_level, message, ...details: readonly unknown[]) => {
    const thrown = details.find((detail) => detail instanceof Error);
    if (thrown === undefined) log.warn("auth.library", { message });
    else log.error("auth.library", { message }, thrown);
  },
});
