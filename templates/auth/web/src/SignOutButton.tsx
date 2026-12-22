/**
 * Template: the button that ends the session, and says so when it did not.
 *
 * No script can delete the cookie. When the server kept the session, or when
 * nobody knows whether it did, a button that shows the sign-in page anyway
 * can leave the next person at this device signed in as the last one. The
 * two cases have a sentence each: the page never claims more than it knows.
 *
 * The layout of `_authenticated` of the topic `routing` does the same by
 * itself. Use this one where the project signs out in another place:
 * `<SignOutButton signOut={() => signOut(queryClient)} onSignedOut={() => void router.invalidate()} />`.
 *
 * SUBJECT: the sentences. Reading: references/auth/pwa-and-shared-devices.md
 * Checked against React 19.3.1.
 */
import { useActionState } from "react";

import type { SignOutResult } from "./session.ts";

// SUBJECT -------------------------------------------------------------------

const SIGN_OUT_FAILED = {
  "not-ended": "You are still signed in. Try again.",
  unknown: "You may still be signed in. Check the connection and try again.",
} as const satisfies Record<Exclude<SignOutResult, "ended">, string>;

// ----------------------------------------------------------------------------

interface Props {
  readonly signOut: () => Promise<SignOutResult>;
  readonly onSignedOut: () => void;
}

export function SignOutButton({ signOut, onSignedOut }: Props) {
  const [message, submit, busy] = useActionState(async () => {
    const result = await signOut();
    if (result !== "ended") return SIGN_OUT_FAILED[result];
    onSignedOut();
    return "";
  }, "");
  return (
    <form action={submit}>
      <button
        type="submit"
        aria-disabled={busy}
        onClick={(event) => busy && event.preventDefault()}
      >
        Sign out
      </button>
      <output>{message}</output>
    </form>
  );
}
