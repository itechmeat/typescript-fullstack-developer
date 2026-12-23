/**
 * Tests of the sign-in form in a browser, with the actions replaced. The
 * whole path with the real server is the journey of the API package.
 *
 * SUBJECT: the sentences. Reading: references/auth/testing.md
 */
import { expect, test, vi } from "vitest";
import { render } from "vitest-browser-react";

import type { SignInResult } from "./session.ts";
import { type SignInActions, SignInForm } from "./SignInForm.tsx";
import { clickTwiceWhileBusy } from "./test/click-twice.ts";

function setup(results: {
  readonly password?: SignInResult;
  readonly code?: SignInResult;
  readonly passkey?: SignInResult;
}) {
  const actions = {
    withPassword: vi.fn<SignInActions["withPassword"]>(async () => results.password ?? "failed"),
    withCode: vi.fn<SignInActions["withCode"]>(async () => results.code ?? "failed"),
    withPasskey: vi.fn<SignInActions["withPasskey"]>(async ({ autoFill }) =>
      // The offer in the field waits for ever unless the user picks one.
      autoFill ? new Promise<SignInResult>(() => {}) : (results.passkey ?? "failed"),
    ),
  };
  return { actions, onSignedIn: vi.fn<() => void>() };
}

test("a refusal keeps the email, empties the password and does not say which was wrong", async () => {
  const props = setup({ password: "wrong" });
  const screen = await render(<SignInForm {...props} />);
  await screen.getByLabelText("Email").fill("kim@app.test");
  await screen.getByLabelText("Password").fill("wrong horse battery");
  await screen.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect.element(screen.getByText("Email or password is wrong.")).toBeVisible();
  await expect.element(screen.getByLabelText("Email")).toHaveValue("kim@app.test");
  await expect.element(screen.getByLabelText("Password")).toHaveValue("");
  expect(props.onSignedIn).not.toHaveBeenCalled();
});

test("a second factor is asked before the user counts as signed in", async () => {
  const props = setup({ password: "second-factor", code: "signed-in" });
  const screen = await render(<SignInForm {...props} />);
  await screen.getByLabelText("Email").fill("kim@app.test");
  await screen.getByLabelText("Password").fill("correct horse battery");
  await screen.getByRole("button", { name: "Sign in", exact: true }).click();
  await screen.getByLabelText("Code from your authenticator app").fill("123456");
  expect(props.onSignedIn).not.toHaveBeenCalled();
  await screen.getByRole("button", { name: "Continue" }).click();
  await vi.waitFor(() => expect(props.onSignedIn).toHaveBeenCalledTimes(1));
  expect(props.actions.withCode).toHaveBeenCalledWith("123456");
});

test("passkeys: offered in the field once, and by the button", async () => {
  vi.stubGlobal("PublicKeyCredential", { isConditionalMediationAvailable: async () => true });
  const props = setup({ passkey: "signed-in" });
  const screen = await render(<SignInForm {...props} />);
  // A page that renders again passes new objects. They do not start a second offer.
  await screen.rerender(
    <SignInForm actions={{ ...props.actions }} onSignedIn={props.onSignedIn} />,
  );
  await vi.waitFor(() => expect(props.actions.withPasskey).toHaveBeenCalled());
  await screen.getByRole("button", { name: "Sign in with a passkey" }).click();
  await vi.waitFor(() => expect(props.onSignedIn).toHaveBeenCalledTimes(1));
  const calls = props.actions.withPasskey.mock.calls.map(([{ autoFill }]) => autoFill);
  expect(calls).toEqual([true, false]);
});

test("a second click while the form is busy does nothing", async () => {
  const props = setup({});
  const answers: ((result: SignInResult) => void)[] = [];
  const pending = async () => new Promise<SignInResult>((resolve) => void answers.push(resolve));
  props.actions.withPassword.mockImplementation(pending);
  props.actions.withCode.mockImplementation(pending);
  props.actions.withPasskey.mockImplementation(pending);
  const screen = await render(<SignInForm {...props} />);

  await clickTwiceWhileBusy(screen.getByRole("button", { name: "Sign in with a passkey" }));
  for (const answer of answers.splice(0)) answer("failed");
  await expect.element(screen.getByText("No passkey was used.", { exact: false })).toBeVisible();
  const asked = props.actions.withPasskey.mock.calls.filter(([{ autoFill }]) => !autoFill);
  expect(asked).toHaveLength(1);

  await screen.getByLabelText("Email").fill("kim@app.test");
  await screen.getByLabelText("Password").fill("correct horse battery");
  await clickTwiceWhileBusy(screen.getByRole("button", { name: "Sign in", exact: true }));
  answers.shift()?.("second-factor");
  await screen.getByLabelText("Code from your authenticator app").fill("123456");
  expect(props.actions.withPassword).toHaveBeenCalledTimes(1);

  await clickTwiceWhileBusy(screen.getByRole("button", { name: "Continue" }));
  answers.shift()?.("wrong");
  await expect.element(screen.getByText("The code is wrong or has expired.")).toBeVisible();
  expect(props.actions.withCode).toHaveBeenCalledTimes(1);

  // The server refuses every further code of an attempt that is over.
  await screen.getByRole("button", { name: "Start again" }).click();
  await expect.element(screen.getByLabelText("Password")).toBeVisible();
});

test("the fields are what password managers look for", async () => {
  const screen = await render(<SignInForm {...setup({})} />);
  await expect
    .element(screen.getByLabelText("Email"))
    .toHaveAttribute("autocomplete", "username webauthn");
  await expect
    .element(screen.getByLabelText("Password"))
    .toHaveAttribute("autocomplete", "current-password");
});
