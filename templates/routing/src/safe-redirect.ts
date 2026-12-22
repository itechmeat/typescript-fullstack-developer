/**
 * Template: the check of a redirect target that came from the address bar.
 * Place it at `src/safe-redirect.ts`.
 *
 * The guard writes the page the user wanted into `?redirect=`, and the
 * sign-in page goes there afterwards. Anybody can write that parameter: a
 * link to the real sign-in page with `?redirect=https://evil.example` would
 * send a user who just signed in to another site. Only an address inside
 * this app passes; everything else becomes the fallback.
 *
 * The obvious check (`startsWith("/")`, not `startsWith("//")`) is not
 * enough: browsers read `/\evil.example` as another host, drop tabs and
 * line breaks inside an address, and turn `/.//evil.example` into
 * `//evil.example`. So the URL parser decides, and its result is what is
 * returned. The law is in safe-redirect.test.ts.
 *
 * Reading: references/routing/guards-and-context.md
 */

// SUBJECT: where to go when there is no usable target ------------------------

export const REDIRECT_FALLBACK = "/";

// ----------------------------------------------------------------------------

/** Never requested. It only gives the parser an origin to compare with. */
const ORIGIN = "https://app.invalid";

export function safeRedirect(target: string): string {
  // Without this line "subjects" and "https://app.invalid/x" would pass.
  if (!target.startsWith("/") || !URL.canParse(target, ORIGIN)) return REDIRECT_FALLBACK;
  const url = new URL(target, ORIGIN);
  const inside = `${url.pathname}${url.search}${url.hash}`;
  if (url.origin !== ORIGIN || inside.startsWith("//")) return REDIRECT_FALLBACK;
  return inside;
}
