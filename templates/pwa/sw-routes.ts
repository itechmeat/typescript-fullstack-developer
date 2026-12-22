/**
 * Template: which caching rule a request gets. Place it at
 * src/pwa/sw-routes.ts. The service worker (sw.ts) calls it for every
 * request; it is a pure function so a unit test can check every rule.
 *
 * Defaults and why (references/pwa/caching.md):
 * - Built JS, CSS and HTML are precached by the plugin; this file never
 *   sees them as anything but "bypass" or "navigation".
 * - "navigation": page loads inside the app answer with the precached
 *   app shell, so the app starts offline.
 * - "api" and "auth" paths always go to the network. Their responses
 *   belong to one user; the Cache API keys by URL alone and would hand
 *   them to the next user of the device. Offline data lives in IndexedDB.
 * - Public images: cache first with a limit. Everything else: bypass.
 *
 * How to adapt: edit the SUBJECT block.
 * Checked against TypeScript 7.1.2 and Workbox 7.4.1.
 */

// SUBJECT: the paths of the app ----------------------------------------------

/** Paths that must never be answered from a cache or by the app shell. */
export const NETWORK_ONLY_PREFIXES = ["/api/", "/auth/"] as const;
/** Public images that may be cached on the device. */
export const PUBLIC_IMAGE_PREFIXES = ["/images/", "/icons/"] as const;

// ----------------------------------------------------------------------------

export type RouteKind = "navigation" | "public-image" | "bypass";

export interface RequestFacts {
  readonly url: URL;
  readonly method: string;
  readonly mode: RequestMode;
  readonly destination: RequestDestination;
  /** The origin of the service worker (self.location.origin). */
  readonly origin: string;
}

const startsWithAny = (path: string, prefixes: readonly string[]): boolean =>
  prefixes.some((prefix) => path.startsWith(prefix));

export function classify(request: RequestFacts): RouteKind {
  if (request.method !== "GET") return "bypass";
  if (request.url.origin !== request.origin) return "bypass";
  const path = request.url.pathname;
  if (startsWithAny(path, NETWORK_ONLY_PREFIXES)) return "bypass";
  if (request.mode === "navigate") return "navigation";
  if (request.destination === "image" && startsWithAny(path, PUBLIC_IMAGE_PREFIXES))
    return "public-image";
  return "bypass";
}

/** Denylist for the navigation route: the same prefixes as regular expressions. */
export const navigationDenylist: RegExp[] = NETWORK_ONLY_PREFIXES.map(
  (prefix) => new RegExp(`^${prefix.replaceAll("/", "\\/")}`),
);
