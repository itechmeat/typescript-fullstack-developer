/**
 * Template: sign in with a passkey, or with an email and a password, and a
 * second factor when the account has one.
 *
 * - A wrong address and a wrong password get the same sentence. The server
 *   does not tell them apart, and the page must not guess.
 * - `autoComplete` is what password managers and passkeys go by:
 *   "username webauthn" puts the passkeys into the list of the email field,
 *   "current-password" fills the password, "one-time-code" the code.
 *   Pasting is never blocked.
 * - The passkey offer in the field starts once, with the page. It waits
 *   without a dialog and ends when the button starts its own.
 * - The email stays in its field after a refusal; the password does not.
 * - A busy button keeps the focus (`aria-disabled`) and drops the click by
 *   itself. Without that React runs the second submission after the first: it
 *   costs an attempt of the limiter, and a used code is refused.
 * - A cancelled passkey dialog is not reported as an error to fear: the same
 *   error covers "cancelled", "timed out" and "none on this device".
 *
 * SUBJECT: the sentences and the links (sign up, forgotten password).
 * Reading: references/auth/react-client.md, references/auth/passkeys-and-two-factor.md
 * Checked against React 19.3.1.
 */
import { useActionState, useEffect, useEffectEvent, useId, useState } from "react";

import type { SignInResult } from "./session.ts";

export interface SignInActions {
  readonly withPassword: (credentials: {
    readonly email: string;
    readonly password: string;
  }) => Promise<SignInResult>;
  readonly withCode: (code: string) => Promise<SignInResult>;
  readonly withPasskey: (options: { readonly autoFill: boolean }) => Promise<SignInResult>;
}

interface Props {
  readonly actions: SignInActions;
  readonly onSignedIn: () => void;
}

// SUBJECT -------------------------------------------------------------------

const MESSAGES: Readonly<Record<SignInResult, string>> = {
  "signed-in": "",
  "second-factor": "",
  wrong: "Email or password is wrong.",
  "not-verified": "Confirm your email address first. We have sent you a new link.",
  "too-many": "Too many attempts. Wait a minute and try again.",
  failed: "Sign in failed. Try again.",
};
const WRONG_CODE = "The code is wrong or has expired.";
const NO_PASSKEY = "No passkey was used. Try again or use your password.";

// ----------------------------------------------------------------------------

const textOf = (form: FormData, name: string): string => {
  const value = form.get(name);
  return typeof value === "string" ? value : "";
};

async function offersPasskeysInField(): Promise<boolean> {
  if (typeof PublicKeyCredential === "undefined") return false;
  // Older browsers have passkeys without this question.
  return (await PublicKeyCredential.isConditionalMediationAvailable?.()) ?? false;
}

export function SignInForm({ actions, onSignedIn }: Props) {
  const [step, setStep] = useState<"password" | "code">("password");

  // Not dependencies: a new object from the page must not start a second offer.
  const offerPasskey = useEffectEvent(async () => actions.withPasskey({ autoFill: true }));
  const enter = useEffectEvent(() => onSignedIn());
  useEffect(() => {
    let left = false;
    const offer = async () => {
      if (!(await offersPasskeysInField()) || left) return;
      const result = await offerPasskey();
      // Every other result is the offer being ignored or replaced by the dialog.
      if (result === "signed-in" && !left) enter();
    };
    void offer();
    return () => {
      left = true;
    };
  }, []);

  return step === "password" ? (
    <PasswordStep
      actions={actions}
      onSignedIn={onSignedIn}
      onSecondFactor={() => setStep("code")}
    />
  ) : (
    <>
      <CodeStep actions={actions} onSignedIn={onSignedIn} />
      {/* After five wrong codes, or ten minutes, the server refuses every code of this attempt. */}
      <button type="button" onClick={() => setStep("password")}>
        Start again
      </button>
    </>
  );
}

function PasswordStep({
  actions,
  onSignedIn,
  onSecondFactor,
}: Props & { readonly onSecondFactor: () => void }) {
  const id = useId();
  const [state, submit, busy] = useActionState(
    async (_: { readonly email: string; readonly message: string }, form: FormData) => {
      const email = textOf(form, "email");
      const result = await actions.withPassword({ email, password: textOf(form, "password") });
      if (result === "signed-in") onSignedIn();
      if (result === "second-factor") onSecondFactor();
      return { email, message: MESSAGES[result] };
    },
    { email: "", message: "" },
  );
  const [passkeyMessage, askPasskey, asking] = useActionState(async () => {
    const result = await actions.withPasskey({ autoFill: false });
    if (result === "signed-in") onSignedIn();
    return result === "signed-in" ? "" : NO_PASSKEY;
  }, "");

  return (
    <>
      <form action={askPasskey}>
        <button
          type="submit"
          aria-disabled={asking}
          onClick={(event) => asking && event.preventDefault()}
        >
          Sign in with a passkey
        </button>
        <output>{passkeyMessage}</output>
      </form>
      <form action={submit}>
        <label htmlFor={`${id}-email`}>Email</label>
        <input
          id={`${id}-email`}
          name="email"
          type="email"
          autoComplete="username webauthn"
          defaultValue={state.email}
          required
        />
        <label htmlFor={`${id}-password`}>Password</label>
        <input
          id={`${id}-password`}
          name="password"
          type="password"
          autoComplete="current-password"
          required
        />
        <button
          type="submit"
          aria-disabled={busy}
          onClick={(event) => busy && event.preventDefault()}
        >
          Sign in
        </button>
        <output>{state.message}</output>
      </form>
    </>
  );
}

function CodeStep({ actions, onSignedIn }: Props) {
  const id = useId();
  const [message, submit, busy] = useActionState(async (_: string, form: FormData) => {
    const result = await actions.withCode(textOf(form, "code"));
    if (result === "signed-in") onSignedIn();
    if (result === "wrong") return WRONG_CODE;
    return MESSAGES[result];
  }, "");

  return (
    <form action={submit}>
      <label htmlFor={`${id}-code`}>Code from your authenticator app</label>
      <input
        id={`${id}-code`}
        name="code"
        inputMode="numeric"
        autoComplete="one-time-code"
        required
      />
      <button
        type="submit"
        aria-disabled={busy}
        onClick={(event) => busy && event.preventDefault()}
      >
        Continue
      </button>
      <output>{message}</output>
    </form>
  );
}
