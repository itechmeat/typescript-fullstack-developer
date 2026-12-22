/**
 * Template: the code under test. It imports the mail module directly, which
 * is the case where a module mock is the tool. When you write the code
 * yourself, prefer passing the sender in as a parameter: then the test
 * passes a plain function and needs no module mock at all.
 *
 * Reading: references/vitest/module-mocks.md
 */
import { formatAddress, sendWelcome } from "./subject-mailer.ts";

// SUBJECT -------------------------------------------------------------------

export interface Account {
  readonly email: string;
  readonly welcomed: boolean;
}

/** Signs up an address. A failed welcome mail does not fail the signup. */
export async function signUp(rawEmail: string): Promise<Account> {
  const email = formatAddress(rawEmail);
  try {
    await sendWelcome(email);
    return { email, welcomed: true };
  } catch {
    return { email, welcomed: false };
  }
}
