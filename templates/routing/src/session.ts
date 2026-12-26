/**
 * Template: who is signed in, as one query. Place it at `src/session.ts`.
 *
 * Guards, the header and the sign-in page all read this entry, so a page
 * load asks the server once, however many routes are guarded. A failed
 * request is not cached: the next navigation asks again.
 *
 * The answer decides what the app shows. It protects nothing: the code and
 * the routes are in the browser. The API checks every request by itself.
 *
 * This query is where the page learns that the user is another one, or
 * nobody. So it removes the private answers of the last one before it
 * returns (private-queries.ts).
 *
 * The topic `auth` owns the session itself. Its `auth/web/src/session.ts`
 * replaces this file and keeps the names.
 *
 * SUBJECT: the endpoints and the fields of the user.
 * Reading: references/routing/guards-and-context.md
 * Checked against @tanstack/react-query 5.108.10 and Zod 4.6.7.
 */

import { type QueryClient, queryOptions } from "@tanstack/react-query";
import { z } from "zod";

import { fetchJson, HttpError } from "./fetch-json.ts";
import { forgetPrivate } from "./private-queries.ts";

// SUBJECT -------------------------------------------------------------------

const User = z.object({ id: z.string().min(1), name: z.string().min(1) });

/** `{ "user": null }` with status 200 means signed out. A 401 would be an error here. */
const Session = z.object({ user: User.nullable() });
export type Session = z.output<typeof Session>;

const SESSION_URL = "/api/session";

/** How long a guard trusts the last answer. */
const SESSION_STALE_MS = 5 * 60_000;

// ----------------------------------------------------------------------------

const SESSION_KEY = ["session"] as const;

export const sessionOptions = queryOptions({
  queryKey: SESSION_KEY,
  queryFn: async ({ client, signal }) => {
    const session = await fetchJson(SESSION_URL, Session, { signal });
    const last = client.getQueryData<Session>(SESSION_KEY);
    if (last?.user?.id !== session.user?.id) await forgetPrivate(client);
    return session;
  },
  staleTime: SESSION_STALE_MS,
});

export async function signIn(
  queryClient: QueryClient,
  credentials: { readonly email: string; readonly password: string },
): Promise<void> {
  const session = await fetchJson(SESSION_URL, Session, { method: "POST", body: credentials });
  await forgetPrivate(queryClient);
  // An older request must not answer over the new session.
  await queryClient.cancelQueries({ queryKey: SESSION_KEY });
  queryClient.setQueryData(sessionOptions.queryKey, session);
}

/** Drops every cached answer: the next user must not see the last one's data. */
export function forgetAnswers(queryClient: QueryClient): void {
  queryClient.clear();
  queryClient.setQueryData(sessionOptions.queryKey, { user: null });
}

/**
 * What is known afterwards. `unknown`: no answer came, or the server failed
 * on the way. The session may have ended or not, and the page must not claim
 * either.
 */
export type SignOutResult = "ended" | "not-ended" | "unknown";

/** Forgets the answers only when the session has ended. */
export async function signOut(queryClient: QueryClient): Promise<SignOutResult> {
  try {
    await fetchJson(SESSION_URL, Session, { method: "DELETE" });
  } catch (error) {
    const refused = error instanceof HttpError && error.status < 500;
    return refused ? "not-ended" : "unknown";
  }
  forgetAnswers(queryClient);
  return "ended";
}
