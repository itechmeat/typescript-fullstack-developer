/**
 * Template: the guard. Every route file in `_authenticated/` is behind it.
 * The underscore keeps the folder out of the address.
 *
 * `beforeLoad` runs before the loaders and components of all children, so
 * no private request is sent and nothing private is painted first. A check
 * inside a component comes too late for both.
 *
 * The guard is a convenience for the user. The API decides who may read.
 *
 * A sign-out can fail, or end without an answer. The page stays then and says
 * what it knows, so nobody walks away from a device that only looks signed
 * out.
 *
 * SUBJECT: the sentences. Reading: references/routing/guards-and-context.md
 */

import { createFileRoute, Outlet, redirect, useRouter } from "@tanstack/react-router";
import { useActionState } from "react";

import { sessionOptions, signOut } from "#app/session.ts";

// SUBJECT
const SIGN_OUT_FAILED = {
  "not-ended": "You are still signed in. Try again.",
  unknown: "You may still be signed in. Check the connection and try again.",
} as const;

export const Route = createFileRoute("/_authenticated")({
  beforeLoad: async ({ context, location }) => {
    const { user } = await context.queryClient.query(sessionOptions);
    if (user === null) {
      // `location` is the page being opened; the router's state still has the old one.
      throw redirect({ to: "/sign-in", search: { redirect: location.href } });
    }
    // Children read `context.user`, and its type is not nullable.
    return { user };
  },
  component: AuthenticatedLayout,
});

function AuthenticatedLayout() {
  const router = useRouter();
  const { queryClient, user } = Route.useRouteContext();
  const [failure, submit, busy] = useActionState(async () => {
    const result = await signOut(queryClient);
    if (result !== "ended") return SIGN_OUT_FAILED[result];
    // The guard runs again and sends the user to the sign-in page.
    await router.invalidate();
    return "";
  }, "");
  return (
    <>
      <form action={submit}>
        Signed in as {user.name}{" "}
        <button
          type="submit"
          aria-disabled={busy}
          onClick={(event) => busy && event.preventDefault()}
        >
          Sign out
        </button>
        <output>{failure}</output>
      </form>
      <Outlet />
    </>
  );
}
