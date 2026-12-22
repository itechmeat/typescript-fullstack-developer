/**
 * Template: what "best effort" promises, and what it does not.
 *
 * - `hand` returns before the mail is sent and never throws.
 * - `settled` waits for every mail that has started, also for one that is
 *   handed over while it waits, and a failure does not end the wait.
 * - A failure is logged once with its kind.
 *
 * SUBJECT: nothing. Reading: references/auth/passwords-and-recovery.md
 */
import { expect, test } from "bun:test";

import { bestEffortMail } from "./best-effort-mail.ts";

function mailbox() {
  const waiting: PromiseWithResolvers<void>[] = [];
  const failed: unknown[] = [];
  const mail = bestEffortMail<{ kind: string }>(
    () => {
      const sending = Promise.withResolvers<void>();
      waiting.push(sending);
      return sending.promise;
    },
    { error: (event, fields) => void failed.push([event, fields]) },
  );
  const state = { settled: false };
  const wait = () => mail.settled().then(() => void (state.settled = true));
  return { mail, waiting, failed, state, wait };
}

test("a stop waits for what has started, also when one fails or another begins", async () => {
  const { mail, waiting, failed, state, wait } = mailbox();
  mail.hand({ kind: "reset" });
  mail.hand({ kind: "verify" });
  const done = wait();

  waiting[0]?.reject(new Error("mail service down"));
  await Bun.sleep(0);
  expect(state.settled).toBe(false);
  mail.hand({ kind: "late" });
  waiting[1]?.resolve();
  await Bun.sleep(0);
  expect(state.settled).toBe(false);

  waiting[2]?.resolve();
  await done;
  expect(failed).toEqual([["auth.mail_failed", { mail: "reset" }]]);
});

test("a sender that throws at once is a failed mail, not a failed request", async () => {
  const failed: string[] = [];
  const mail = bestEffortMail<{ kind: string }>(
    () => {
      throw new Error("not configured");
    },
    { error: (event) => void failed.push(event) },
  );
  mail.hand({ kind: "reset" });
  await mail.settled();
  expect(failed).toEqual(["auth.mail_failed"]);
});
