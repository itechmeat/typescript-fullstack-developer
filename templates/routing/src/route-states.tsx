/**
 * Template: what a route shows while it loads, when it fails and when there
 * is nothing at the address. Place it at `src/route-states.tsx`. The router
 * uses them for every route; a route sets its own `pendingComponent`,
 * `errorComponent` or `notFoundComponent` only when it can say more.
 *
 * SUBJECT: the texts. Reading: references/routing/pending-errors-not-found.md
 * Checked against @tanstack/react-router 1.172.1 and
 * @tanstack/react-query 5.108.10.
 */

import { useQueryErrorResetBoundary } from "@tanstack/react-query";
import { Link, useRouter } from "@tanstack/react-router";
import { useEffect } from "react";

/** Shown after one second of waiting (`defaultPendingMs`), then for at least half a second. */
export function Pending() {
  return (
    <p>
      <output>Loading</output>
    </p>
  );
}

export function PageError() {
  const router = useRouter();
  const { reset } = useQueryErrorResetBoundary();

  // Lets the failed query fetch again when the route renders once more.
  useEffect(() => {
    reset();
  }, [reset]);

  return (
    <div role="alert">
      <h1 tabIndex={-1}>This page could not be loaded</h1>
      {/* No cause and no text of the error: a defect in the code and a lost connection are both a TypeError. */}
      <p>Something went wrong. Check the connection and try again.</p>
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
