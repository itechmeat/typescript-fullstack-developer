/**
 * Template: who is signed in, asked by whoever sends the outbox. Place it at
 * src/pwa/outbox-session.ts. The page and the service worker use the same
 * `sessionUser`, so neither can forget it.
 *
 * The browser adds the cookie of the moment to a stored write. So before
 * each round of sending the server is asked whose cookie that is; what the
 * page remembers is not enough, because another tab can have changed it.
 *
 * SUBJECT: an app without any sign-in replaces the last line by
 * `export const sessionUser = nobodySignsIn;`. Its entries have no owner,
 * and no made-up one is needed.
 * Reading: references/pwa/offline-data.md
 */

import { property } from "./push-message.ts";

/** The id of the signed-in user, or null for nobody. Rejects when it cannot be told. */
export type SessionUser = () => Promise<string | null>;

/** For an app without sign-in. */
export const nobodySignsIn: SessionUser = async () => null;

const SESSION_URL = "/api/session";
/** How long the answer may take. Without a limit a request that hangs stops the outbox. */
const SESSION_LIMIT_MS = 10_000;

/** Reads the route of the topic `auth`: `{ "user": { "id": ... } }`, or `{ "user": null }`. */
export const userOfSession: SessionUser = async () => {
  const response = await fetch(SESSION_URL, {
    credentials: "same-origin",
    cache: "no-store",
    signal: AbortSignal.timeout(SESSION_LIMIT_MS),
  });
  const body: unknown = response.ok ? await response.json() : undefined;
  const user = property(body, "user");
  const id = property(user, "id");
  if (user === null) return null;
  if (typeof id !== "string" || id === "") throw new Error(`${SESSION_URL} names no user`);
  return id;
};

export const sessionUser: SessionUser = userOfSession;
