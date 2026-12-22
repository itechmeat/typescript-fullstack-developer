/**
 * Template: mail that is handed over without waiting, best effort.
 *
 * Authentication must not wait for the mail service: the answer for a known
 * address would be slower than for an unknown one. So the sending goes on
 * after the answer, and this is all it promises:
 * - a failure is logged and not repeated;
 * - a clean stop waits for what has started (`settled()`), up to the
 *   deadline of the shutdown;
 * - a crash loses it. Nothing durable knows that the mail was owed.
 *
 * That is enough where the user can ask for the mail again: a link to
 * verify an address or to reset a password. Mail that nobody asks for a
 * second time (a changed password, an invitation that a process depends on)
 * needs a durable handoff: write it as a job in the transaction that caused
 * it, and answer the same for every address. How:
 * references/architecture/async-work.md
 *
 * SUBJECT: nothing. Reading: references/auth/passwords-and-recovery.md
 */
import type { AuthLog } from "./auth-events.ts";

export interface BestEffortMail<Mail extends { readonly kind: string }> {
  /** Starts the sending and returns at once. Never throws. */
  readonly hand: (mail: Mail) => void;
  /** Resolves when nothing is being sent any more. Race it against the deadline of the stop. */
  readonly settled: () => Promise<void>;
}

export function bestEffortMail<Mail extends { readonly kind: string }>(
  send: (mail: Mail) => Promise<void>,
  log: Pick<AuthLog, "error">,
): BestEffortMail<Mail> {
  const started = new Set<Promise<void>>();
  return {
    hand: (mail) => {
      const sending = (async () => send(mail))()
        .catch((error: unknown) => log.error("auth.mail_failed", { mail: mail.kind }, error))
        .finally(() => started.delete(sending));
      started.add(sending);
    },
    settled: async () => {
      // A request that is still open may hand over another one meanwhile.
      while (started.size > 0) await Promise.all(started);
    },
  };
}
