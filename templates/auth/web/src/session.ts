/**
 * Template: who is signed in, with Better Auth behind it. It replaces the
 * `src/session.ts` of the topic `routing` and keeps its names, so the guard
 * in `_authenticated/route.tsx` and the header work unchanged.
 *
 * - The answer comes from our own `/api/session`. Signed out is
 *   `{ user: null }` with 200. The endpoint of the library would also return
 *   the session token to every script of the page.
 * - `signIn` returns what happened, because three outcomes are not failures
 *   of the program: a second factor is asked, the address is not verified,
 *   the password is wrong. The page has a sentence for each.
 * - `signOut` asks the server first, because no script can delete an
 *   HttpOnly cookie. It returns what is known: ended, not ended, or unknown.
 * - The session query is where the page learns that the user is another one,
 *   or nobody: a session that expired, another account in another tab. It
 *   removes the private answers of the last user before it returns.
 * - Other tabs hear about a new user and about a sign-out through a
 *   BroadcastChannel. Without it they keep showing the last user until they
 *   read the session again.
 *
 * SUBJECT: the fields of the user.
 * Reading: references/auth/react-client.md
 * Checked against better-auth 1.7.32, @tanstack/react-query 5.108.10, Zod 4.6.7.
 */
import { hashKey, type QueryClient, queryOptions } from "@tanstack/react-query";
import { z } from "zod";

import { authClient } from "./auth-client.ts";
import { fetchJson } from "./fetch-json.ts";
import { ROLES } from "./policy.ts";
import { forgetPrivate } from "./private-queries.ts";
import { claimUserData, clearUserData } from "./user-data.ts";

// SUBJECT -------------------------------------------------------------------

const User = z.object({ id: z.string().min(1), name: z.string() });

// ----------------------------------------------------------------------------

const Membership = z.object({ organizationId: z.string(), roles: z.array(z.enum(ROLES)) });
const Session = z.object({
  user: User.nullable(),
  memberships: z.array(Membership).default([]),
  assurance: z.enum(["one-factor", "two-factor"]).default("one-factor"),
});
export type Session = z.output<typeof Session>;

const SESSION_URL = "/api/session";
const SESSION_STALE_MS = 5 * 60_000;
const SIGNED_OUT: Session = { user: null, memberships: [], assurance: "one-factor" };
const CHANNEL = "session";
const SESSION_KEY = ["session"] as const;

const Message = z.discriminatedUnion("kind", [
  /** Somebody chose to sign out: what the browser stores goes too. */
  z.object({ kind: z.literal("signed-out") }),
  /** The cookie belongs to this user now, or to nobody. */
  z.object({ kind: z.literal("identity"), userId: z.string().nullable() }),
]);

/** The channel a page listens on. A message is not delivered to the channel that sends it. */
const channels = new WeakMap<QueryClient, BroadcastChannel>();

function tell(queryClient: QueryClient, message: z.output<typeof Message>): void {
  const own = channels.get(queryClient);
  const channel = own ?? new BroadcastChannel(CHANNEL);
  channel.postMessage(message);
  if (own === undefined) channel.close();
}

const userIdIn = (queryClient: QueryClient): string | null =>
  queryClient.getQueryData<Session>(SESSION_KEY)?.user?.id ?? null;

export const sessionOptions = queryOptions({
  queryKey: SESSION_KEY,
  queryFn: async ({ client, signal }) => {
    const session = await fetchJson(SESSION_URL, Session, { signal });
    const userId = session.user?.id ?? null;
    if (userId !== userIdIn(client)) {
      await forgetPrivate(client);
      tell(client, { kind: "identity", userId });
    }
    if (userId !== null) await claimUserData(userId);
    return session;
  },
  staleTime: SESSION_STALE_MS,
});

export type SignInResult =
  | "signed-in"
  | "second-factor"
  | "wrong"
  | "not-verified"
  | "too-many"
  | "failed";

interface Failure {
  readonly status: number;
  readonly code?: string | undefined;
}

function resultOf(error: Failure): SignInResult {
  if (error.code === "EMAIL_NOT_VERIFIED") return "not-verified";
  if (error.status === 429) return "too-many";
  return error.status === 401 ? "wrong" : "failed";
}

/** The client throws when no answer came, for example offline: status 0 becomes "failed" or "unknown". */
const noAnswer = () => ({ data: null, error: { status: 0, code: undefined } }) as const;

/** Drops the old answer, so that the next guard asks the server who this is. */
async function refreshSession(queryClient: QueryClient): Promise<"signed-in"> {
  await queryClient.invalidateQueries({ queryKey: sessionOptions.queryKey, refetchType: "all" });
  return "signed-in";
}

export async function signIn(
  queryClient: QueryClient,
  credentials: { readonly email: string; readonly password: string },
): Promise<SignInResult> {
  const { data, error } = await authClient.signIn.email(credentials).catch(noAnswer);
  if (error !== null) return resultOf(error);
  // Set only when the account has a second factor. There is no session yet.
  if ("twoFactorRedirect" in data) return "second-factor";
  return refreshSession(queryClient);
}

export async function signInWithCode(
  queryClient: QueryClient,
  code: string,
): Promise<SignInResult> {
  const { error } = await authClient.twoFactor.verifyTotp({ code }).catch(noAnswer);
  return error === null ? refreshSession(queryClient) : resultOf(error);
}

/** `autoFill` offers passkeys in the list of the email field instead of opening a dialog. */
export async function signInWithPasskey(
  queryClient: QueryClient,
  options: { readonly autoFill: boolean } = { autoFill: false },
): Promise<SignInResult> {
  const { error } = await authClient.signIn.passkey(options).catch(noAnswer);
  return error === null ? refreshSession(queryClient) : "failed";
}

/** Drops every cached answer. What this browser stores for the user stays: it may be the same one again. */
export function forgetAnswers(queryClient: QueryClient): void {
  queryClient.clear();
  queryClient.setQueryData(sessionOptions.queryKey, SIGNED_OUT);
}

/** A deletion that fails is reported and does not undo the sign-out: the next other user deletes again. */
async function forget(queryClient: QueryClient): Promise<void> {
  forgetAnswers(queryClient);
  await clearUserData().catch((error: unknown) => window.reportError(error));
}

/**
 * What is known afterwards. `unknown`: no answer came, or the server could not
 * tell. The session may have ended or not, and the page must not claim either.
 */
export type SignOutResult = "ended" | "not-ended" | "unknown";

/** Deletes what the browser holds only when the session has ended. */
export async function signOut(queryClient: QueryClient): Promise<SignOutResult> {
  const { error } = await authClient.signOut().catch(noAnswer);
  if (error !== null) {
    const refused = error.status >= 400 && error.status < 500;
    return refused || error.code === "SESSION_NOT_ENDED" ? "not-ended" : "unknown";
  }
  await forget(queryClient);
  tell(queryClient, { kind: "signed-out" });
  return "ended";
}

/**
 * Call it once, next to the router: `onIdentityChange(queryClient, () => router.invalidate())`.
 * `react` runs the guards again when this page belongs to somebody else now, or to nobody:
 * - another tab signed out: the answers and the stored data go, as here;
 * - another tab signed in as another user: every answer goes before the server is asked;
 * - the session query of this tab finds another user or nobody. The private answers are
 *   gone by then.
 */
export function onIdentityChange(queryClient: QueryClient, react: () => Promise<void>): () => void {
  let shown = userIdIn(queryClient);
  const channel = new BroadcastChannel(CHANNEL);
  channels.set(queryClient, channel);
  channel.addEventListener("message", ({ data }) => {
    const message = Message.safeParse(data);
    if (!message.success) return;
    if (message.data.kind === "signed-out") void forget(queryClient).finally(react);
    else if (message.data.userId !== userIdIn(queryClient)) {
      queryClient.clear();
      void react();
    }
  });
  const stop = queryClient.getQueryCache().subscribe(({ type, query }) => {
    if (type !== "updated" || query.queryHash !== hashKey(SESSION_KEY)) return;
    if (query.state.status !== "success") return;
    const last = shown;
    shown = userIdIn(queryClient);
    // From nobody to somebody is a sign-in: that page moves on by itself.
    if (last !== null && last !== shown) void react();
  });
  return () => {
    stop();
    channels.delete(queryClient);
    channel.close();
  };
}
