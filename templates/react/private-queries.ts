/**
 * Template: the keys of answers that belong to one signed-in user.
 *
 * Two layers, because each alone has a hole:
 * 1. The key carries the user. An answer for one user is never found under
 *    the key of another, also when it arrives late.
 * 2. When the user changes, also to nobody, the private answers are removed
 *    before the new user is known to the page. The session query calls
 *    `forgetPrivate` (`session.ts` of the topics `routing` and `auth`).
 *
 * An answer that is the same for everybody has a key without the user. When
 * the answer also depends on a tenant, the tenant is one more part of the
 * key: `privateKey(userId, "documents", organizationId)`.
 *
 * SUBJECT: nothing. Reading: references/react/data-fetching.md
 * Checked against @tanstack/react-query 5.108.10.
 */
import type { QueryClient } from "@tanstack/react-query";

const PRIVATE = "private";

export const privateKey = <const Rest extends readonly unknown[]>(userId: string, ...rest: Rest) =>
  [PRIVATE, userId, ...rest] as const;

/** Stops what is being loaded for the last user and removes what was. */
export async function forgetPrivate(queryClient: QueryClient): Promise<void> {
  await queryClient.cancelQueries({ queryKey: [PRIVATE] });
  queryClient.removeQueries({ queryKey: [PRIVATE] });
}
