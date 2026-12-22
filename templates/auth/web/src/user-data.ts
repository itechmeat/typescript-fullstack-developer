/**
 * Template: what this browser stores for a user, and how it goes away.
 *
 * Whoever stores something of a user outside the query cache (an IndexedDB
 * of drafts, a cache of the service worker, a push subscription) registers
 * its deletion here, in the module that stores it. Sign-out runs them all.
 *
 * `claimUserData` covers the way out nobody clicks: a session expires, and
 * another person signs in on the same device. It remembers the id of the
 * owner and clears everything when the next user is a different one.
 *
 * SUBJECT: nothing here; call `onClearUserData` where data is stored.
 * Reading: references/auth/pwa-and-shared-devices.md
 */

const OWNER_KEY = "user-data-owner";

type Clear = () => Promise<unknown>;

const clears = new Set<Clear>();

/** Registers a deletion. Returns the function that takes it back. */
export function onClearUserData(clear: Clear): () => void {
  clears.add(clear);
  return () => void clears.delete(clear);
}

/** Runs every deletion, also when one fails, and then reports the failures. */
export async function clearUserData(): Promise<void> {
  const results = await Promise.allSettled([...clears].map((clear) => clear()));
  const failures = results
    .filter((result) => result.status === "rejected")
    .map((result): unknown => result.reason);
  if (failures.length > 0) throw new AggregateError(failures, "Some user data was not deleted");
  localStorage.removeItem(OWNER_KEY);
}

/** Call it with the user of every session that was read, before anything is shown. */
export async function claimUserData(userId: string): Promise<void> {
  const owner = localStorage.getItem(OWNER_KEY);
  if (owner !== null && owner !== userId) await clearUserData();
  localStorage.setItem(OWNER_KEY, userId);
}
