/**
 * Template: what a route shows while it loads, when it fails and when there
 * is nothing at the address. Place it at `src/route-states.tsx`. The router
 * uses them for every route; a route sets its own `pendingComponent`,
 * `errorComponent` or `notFoundComponent` only when it can say more.
 *
 * SUBJECT: the texts. Reading: references/routing/pending-errors-not-found.md
 * Checked against @tanstack/react-router 1.172.1 and
 * @tanstack/react-query 5.108.9.
 */

import { useQueryErrorResetBoundary } from "@tanstack/react-query";
import { type ErrorComponentProps, Link, useRouter } from "@tanstack/react-router";
import { useEffect } from "react";

/** Shown after one second of waiting (`defaultPendingMs`), then for at least half a second. */
export function Pending() {
  return (
    <p>
      <output>Loading</output>
    </p>
  );
}

export function PageError({ error }: ErrorComponentProps) {
  const router = useRouter();
  const { reset } = useQueryErrorResetBoundary();

  // Lets the failed query fetch again when the route renders once more.
  useEffect(() => {
    reset();
  }, [reset]);

  // The text of an error is for the log, not for the user.
  const offline = error instanceof TypeError;
  return (
    <div role="alert">
      <h1 tabIndex={-1}>This page could not be loaded</h1>
      <p>{offline ? "Check the connection and try again." : "Something went wrong on our side."}</p>
      {/* `reset` of the props only renders again; `invalidate` also runs the loader again. */}
      <button type="button" onClick={() => void router.invalidate()}>
        Try again
      </button>
    </div>
  );
}

export function NotFound() {
  return (
    <>
      <h1 tabIndex={-1}>Page not found</h1>
      <p>
        <Link to="/">Go to the start page</Link>
      </p>
    </>
  );
}
