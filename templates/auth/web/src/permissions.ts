/**
 * Template: the policy of the API, asked by the page.
 *
 * `useCan` hides a control the user has no use for. `requirePermission`
 * keeps a user off a page that would only show refusals; call it in
 * `beforeLoad`, below the guard of `_authenticated`. Neither protects
 * anything: the code and the answer are in the browser, and the API asks
 * the same policy again.
 *
 * An action that only lacks the second factor counts as allowed here: the
 * control stays, the API answers `two_factor_required`, and the page offers
 * to sign in with one. A hidden button would leave the user without a way.
 *
 * SUBJECT: nothing. Reading: references/auth/authorization.md
 * Checked against @tanstack/react-query 5.108.10 and
 * @tanstack/react-router 1.172.1.
 */
import { type QueryClient, useQuery } from "@tanstack/react-query";
import { notFound } from "@tanstack/react-router";

import { type Action, decisionOn, type Target } from "./policy.ts";
import { type Session, sessionOptions } from "./session.ts";

function allows({ user, ...rest }: Session, action: Action, target: Target): boolean {
  return user !== null && decisionOn({ userId: user.id, ...rest }, action, target) !== "refused";
}

/** False while the session is not known. */
export function useCan(action: Action, target: Target): boolean {
  const { data } = useQuery(sessionOptions);
  return data !== undefined && allows(data, action, target);
}

/** Shows the not-found page, as the API does for a record the user may not see. */
export async function requirePermission(
  queryClient: QueryClient,
  action: Action,
  target: Target,
): Promise<void> {
  const session = await queryClient.query(sessionOptions);
  if (!allows(session, action, target)) notFound({ throw: true });
}
