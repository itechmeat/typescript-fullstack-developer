/**
 * Template: the sign-in page. It returns to the page the user wanted.
 *
 * `redirect` is checked inside the schema, so no code of this route can
 * read an unchecked value. Whoever is signed in already is sent on in
 * `beforeLoad`.
 *
 * The form is the smallest one that works. The topic `auth` replaces this
 * file with one for passkeys and a second factor.
 *
 * SUBJECT: the form. Reading: references/routing/guards-and-context.md
 */

import { createFileRoute, redirect, useRouter } from "@tanstack/react-router";
import { useActionState, useId } from "react";
import { z } from "zod";

import { REDIRECT_FALLBACK, safeRedirect } from "#app/safe-redirect.ts";
import { sessionOptions, signIn } from "#app/session.ts";

const SignInSearch = z.object({
  redirect: z.string().transform(safeRedirect).default(REDIRECT_FALLBACK).catch(REDIRECT_FALLBACK),
});

export const Route = createFileRoute("/sign-in")({
  validateSearch: SignInSearch,
  beforeLoad: async ({ context, search }) => {
    const { user } = await context.queryClient.query(sessionOptions);
    if (user !== null) throw redirect({ href: search.redirect, replace: true });
  },
  head: () => ({ meta: [{ title: "Sign in - Subjects app" }] }),
  component: SignInPage,
});

const textOf = (form: FormData, name: string): string => {
  const value = form.get(name);
  return typeof value === "string" ? value : "";
};

function SignInPage() {
  const router = useRouter();
  const { queryClient } = Route.useRouteContext();
  const id = useId();

  const [state, submit, busy] = useActionState(
    async (_: { readonly email: string; readonly failure: string }, form: FormData) => {
      const email = textOf(form, "email");
      const done = await signIn(queryClient, { email, password: textOf(form, "password") }).then(
        () => true,
        () => false,
      );
      if (!done) return { email, failure: "Sign in failed. Try again." };
      // Runs `beforeLoad` again. It sees the user and redirects.
      await router.invalidate();
      return { email, failure: "" };
    },
    { email: "", failure: "" },
  );

  return (
    <>
      <h1 tabIndex={-1}>Sign in</h1>
      <form action={submit}>
        <label htmlFor={`${id}-email`}>Email</label>
        <input
          id={`${id}-email`}
          name="email"
          type="email"
          autoComplete="username"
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
        <output>{state.failure}</output>
      </form>
    </>
  );
}
