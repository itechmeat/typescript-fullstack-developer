/**
 * Template: replacing one export of a module that the code under test
 * imports, with Vitest 5.1.
 *
 * The rules this file follows:
 * 1. `vi.mock` stays at the top level. It is hoisted above the imports, and
 *    since Vitest 5 a nested call is an error.
 * 2. The path is written as `import("./...")`, so the compiler checks it
 *    and types `importOriginal`.
 * 3. Only the effect is replaced; `importOriginal` keeps the pure exports
 *    real, so the test does not restate them.
 * 4. Each test sets the behaviour it needs. `clearMocks` (on by default)
 *    clears the calls before each test but keeps an implementation that an
 *    earlier test set.
 *
 * How to adapt: replace the module path, the replaced export and the
 * SUBJECT tests.
 *
 * Reading: references/vitest/module-mocks.md
 */
import { expect, test, vi } from "vitest";

import { sendWelcome } from "./subject-mailer.ts";
import { signUp } from "./subject-signup.ts";

vi.mock(import("./subject-mailer.ts"), async (importOriginal) => ({
  ...(await importOriginal()),
  sendWelcome: vi.fn(),
}));

const send = vi.mocked(sendWelcome);

// SUBJECT -------------------------------------------------------------------

test("sends the welcome mail to the normalised address", async () => {
  send.mockResolvedValue(undefined);

  const account = await signUp("  Ada@Example.COM ");

  expect(account).toEqual({ email: "ada@example.com", welcomed: true });
  expect(send).toHaveBeenCalledExactlyOnceWith("ada@example.com");
});

test("a failed welcome mail still creates the account", async () => {
  send.mockRejectedValue(new Error("mail service answered 503"));

  const account = await signUp("ada@example.com");

  expect(account).toEqual({ email: "ada@example.com", welcomed: false });
});
