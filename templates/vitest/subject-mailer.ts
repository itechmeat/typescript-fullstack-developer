/**
 * Template: a module with an effect the tests must not run, here an HTTP
 * call to a mail service. `module-mock.test.ts` replaces it.
 *
 * How to adapt: SUBJECT is the real client. Keep pure helpers such as
 * `formatAddress` in the same module only when tests may run them for real.
 *
 * Reading: references/vitest/module-mocks.md
 */

// SUBJECT -------------------------------------------------------------------

/** Pure: safe to run in tests. */
export function formatAddress(email: string): string {
  return email.trim().toLowerCase();
}

/** Effect: sends a request to the mail service. */
export async function sendWelcome(to: string): Promise<void> {
  const response = await fetch("https://mail.invalid/v1/welcome", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ to }),
    // A service that accepts and never answers must not hold the caller.
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`mail service answered ${response.status}`);
}
