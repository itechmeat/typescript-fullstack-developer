/**
 * Template: the push payload shared by the server and the service worker.
 * Place it at src/pwa/push-message.ts.
 *
 * The service worker must show a notification for every push it receives
 * (Chrome and Safari require it; a silent push counts against the site).
 * So a payload that does not parse still yields a notification, never an
 * exception. The payload is plain JSON: the push service limits it to
 * 4096 bytes after encryption, so send an id and a short text, not data.
 *
 * How to adapt: edit the SUBJECT block.
 * Reading: references/pwa/push-notifications.md
 */

export interface PushMessage {
  /** Shown up to 120 characters; the rest is cut. */
  readonly title: string;
  /** Shown up to 500 characters; the rest is cut. */
  readonly body: string;
  /** Same tag replaces an older notification instead of stacking. */
  readonly tag: string;
  /** Path inside the app opened on click. */
  readonly url: string;
}

// SUBJECT: what the user sees when the payload is unusable -------------------

export const FALLBACK_MESSAGE: PushMessage = {
  title: "Subject Tracker",
  body: "Something changed. Open the app to see it.",
  tag: "fallback",
  url: "/",
};

// ----------------------------------------------------------------------------

const text = (value: unknown): string | undefined =>
  typeof value === "string" && value.length > 0 ? value : undefined;

/**
 * One property of a value of unknown shape (a decoded payload, the data of a
 * message or a notification), or undefined when the value is no object.
 */
export function property(value: unknown, key: string): unknown {
  if (typeof value !== "object" || value === null || !(key in value)) return undefined;
  return Reflect.get(value, key);
}

/** A browser reads `/\evil.example` and `/<tab>/evil.example` as another site: ask its own parser. */
function isAppPath(url: string): boolean {
  const app = "https://app.invalid";
  return url.startsWith("/") && URL.canParse(url, app) && new URL(url, app).origin === app;
}

/** Reads a decoded push payload. Never throws; unusable input gives the fallback. */
export function readPushMessage(data: unknown): PushMessage {
  const title = text(property(data, "title"));
  if (title === undefined) return FALLBACK_MESSAGE;
  const url = text(property(data, "url"));
  return {
    title: title.slice(0, 120),
    body: (text(property(data, "body")) ?? "").slice(0, 500),
    tag: text(property(data, "tag")) ?? FALLBACK_MESSAGE.tag,
    // Only same-app paths: a push must not open another site.
    url: url !== undefined && isAppPath(url) ? url : FALLBACK_MESSAGE.url,
  };
}
