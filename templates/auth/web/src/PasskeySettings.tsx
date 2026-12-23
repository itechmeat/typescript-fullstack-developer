/**
 * Template: the passkeys of the signed-in user: list, add, remove.
 *
 * - Adding needs a sign-in of the last hour (`freshAge` in auth.ts), so
 *   nobody adds a key to a browser that was left open. The refusal has its
 *   own sentence, because the user can do something about it.
 * - A device that holds a passkey of this account already is not a failure.
 * - A synced passkey is on all devices of its owner; one that is not synced
 *   is lost with the device. The list says which is which, so that a user
 *   knows when to add a second one.
 *
 * SUBJECT: the sentences. Reading: references/auth/passkeys-and-two-factor.md
 * Checked against @better-auth/passkey 1.7.32 and React 19.3.1.
 */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useActionState } from "react";

import { authClient } from "./auth-client.ts";
import { passkeysOptions } from "./passkey-queries.ts";

// SUBJECT -------------------------------------------------------------------

const MESSAGES: Readonly<Record<string, string>> = {
  SESSION_NOT_FRESH: "Sign out and sign in again to add a passkey.",
  TWO_FACTOR_REQUIRED: "Sign out and sign in with your second factor to add a passkey.",
  ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED: "This device has a passkey for this account already.",
};
const NOT_ADDED = "No passkey was added. Try again.";
const NOT_REMOVED = "The passkey was not removed. Try again.";

// ----------------------------------------------------------------------------

const messageOf = (error: object, otherwise: string): string =>
  ("code" in error && typeof error.code === "string" ? MESSAGES[error.code] : undefined) ??
  otherwise;

/** The client throws when no answer came, for example offline. */
const noAnswer = () => ({ error: {} });

export function PasskeySettings({ userId }: { readonly userId: string }) {
  const queryClient = useQueryClient();
  const options = passkeysOptions(userId);
  const passkeys = useQuery(options);
  const reload = () => queryClient.invalidateQueries({ queryKey: options.queryKey });

  const [addMessage, add, adding] = useActionState(async () => {
    const { error } = await authClient.passkey.addPasskey().catch(noAnswer);
    if (error !== null) return messageOf(error, NOT_ADDED);
    await reload();
    return "Passkey added.";
  }, "");
  const [removeMessage, remove, removing] = useActionState(async (_: string, form: FormData) => {
    const id = form.get("id");
    if (typeof id !== "string") return NOT_REMOVED;
    const { error } = await authClient.passkey.deletePasskey({ id }).catch(noAnswer);
    if (error !== null) return messageOf(error, NOT_REMOVED);
    await reload();
    return "Passkey removed.";
  }, "");

  return (
    <section aria-labelledby="passkeys-title">
      <h2 id="passkeys-title">Passkeys</h2>
      {passkeys.isError && <p role="alert">Your passkeys could not be read.</p>}
      <ul>
        {passkeys.data?.map((passkey) => (
          <li key={passkey.id}>
            {passkey.backedUp ? "Synced passkey" : "Passkey on one device"}
            {`, added ${new Date(passkey.createdAt).toLocaleDateString()}`}
            <form action={remove}>
              <input type="hidden" name="id" value={passkey.id} />
              <button
                type="submit"
                aria-disabled={removing}
                onClick={(event) => removing && event.preventDefault()}
              >
                Remove
              </button>
            </form>
          </li>
        ))}
      </ul>
      <output>{removeMessage}</output>
      <form action={add}>
        <button
          type="submit"
          aria-disabled={adding}
          onClick={(event) => adding && event.preventDefault()}
        >
          Add a passkey
        </button>
        <output>{addMessage}</output>
      </form>
    </section>
  );
}
