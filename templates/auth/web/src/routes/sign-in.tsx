/**
 * Template: the sign-in page. It replaces `src/routes/sign-in.tsx` of the
 * topic `routing` and returns to the page the user wanted, as that one does.
 *
 * SUBJECT: the title. Reading: references/auth/react-client.md
 */
import { createFileRoute, redirect, useRouter } from "@tanstack/react-router";
import { z } from "zod";

import { REDIRECT_FALLBACK, safeRedirect } from "#app/safe-redirect.ts";
import { sessionOptions, signIn, signInWithCode, signInWithPasskey } from "#app/session.ts";
import { SignInForm } from "#app/SignInForm.tsx";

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

function SignInPage() {
  const router = useRouter();
  const { queryClient } = Route.useRouteContext();
  return (
    <>
      <h1 tabIndex={-1}>Sign in</h1>
      <SignInForm
        actions={{
          withPassword: (credentials) => signIn(queryClient, credentials),
          withCode: (code) => signInWithCode(queryClient, code),
          withPasskey: (options) => signInWithPasskey(queryClient, options),
        }}
        // Runs `beforeLoad` again. It sees the user and redirects.
        onSignedIn={() => void router.invalidate()}
      />
    </>
  );
}
