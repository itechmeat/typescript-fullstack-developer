/**
 * Template: offering installation without nagging. Place it at
 * src/pwa/install-prompt.ts. An install button reads it with
 * useSyncExternalStore and calls `install()` from its click handler.
 *
 * The rules (references/pwa/installation.md):
 * - Chromium fires `beforeinstallprompt` when the page meets its install
 *   criteria. Keep the event, call preventDefault() to hold back the
 *   browser's own mini-infobar, and show the app's button instead.
 * - `prompt()` works once per event and only from a user gesture; after a
 *   dismissal wait for the next event.
 * - Safari and Firefox have no such event. Where it does not exist and the
 *   app is not running installed, the button shows instructions instead.
 * - A dismissal is remembered for DISMISS_DAYS; the offer stays out of the
 *   way until then. Never show it on the first visit or over content.
 *
 * Checked against TypeScript 7.1.2 (types for the event: pwa-dom.d.ts).
 */

export type InstallOffer =
  /** Running installed: show nothing. */
  | "installed"
  /** The browser can show its install dialog: show an Install button. */
  | "prompt"
  /** No install event in this browser: show how to install from its menu. */
  | "instructions"
  /** Dismissed recently, or nothing to offer yet. */
  | "hidden";

export interface InstallEnvironment {
  readonly hasInstallEvent: boolean;
  readonly isStandalone: () => boolean;
  readonly now: () => number;
  readonly readDismissedAt: () => number | null;
  readonly writeDismissedAt: (time: number) => void;
  readonly listen: (handlers: {
    onPrompt: (event: BeforeInstallPromptEvent) => void;
    onInstalled: () => void;
  }) => () => void;
}

export interface InstallPrompt {
  readonly subscribe: (listener: () => void) => () => void;
  readonly getSnapshot: () => InstallOffer;
  /** Call from a click handler only. */
  readonly install: () => Promise<"accepted" | "dismissed" | "unavailable">;
  readonly dismiss: () => void;
}

// SUBJECT: how long a dismissal holds -----------------------------------------

export const DISMISS_DAYS = 30;
const DISMISSED_KEY = "install-offer-dismissed-at";

// ----------------------------------------------------------------------------

const DAY_MS = 24 * 60 * 60 * 1000;

export function browserInstallEnvironment(): InstallEnvironment {
  return {
    hasInstallEvent: "BeforeInstallPromptEvent" in window,
    isStandalone: () =>
      window.matchMedia("(display-mode: standalone)").matches ||
      window.matchMedia("(display-mode: window-controls-overlay)").matches ||
      navigator.standalone === true,
    now: () => Date.now(),
    readDismissedAt: () => {
      try {
        const value = Number(localStorage.getItem(DISMISSED_KEY));
        return Number.isFinite(value) && value > 0 ? value : null;
      } catch {
        return null; // Storage is blocked: no dismissal is known.
      }
    },
    writeDismissedAt: (time) => {
      try {
        localStorage.setItem(DISMISSED_KEY, String(time));
      } catch {
        // Storage is blocked or full: the dismissal holds until the next event.
      }
    },
    listen: ({ onPrompt, onInstalled }) => {
      const prompt = (event: BeforeInstallPromptEvent) => {
        event.preventDefault();
        onPrompt(event);
      };
      window.addEventListener("beforeinstallprompt", prompt);
      window.addEventListener("appinstalled", onInstalled);
      return () => {
        window.removeEventListener("beforeinstallprompt", prompt);
        window.removeEventListener("appinstalled", onInstalled);
      };
    },
  };
}

export function createInstallPrompt(env: InstallEnvironment): InstallPrompt {
  let deferred: BeforeInstallPromptEvent | null = null;
  let installed = env.isStandalone();
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of listeners) listener();
  };

  const recentlyDismissed = () => {
    const at = env.readDismissedAt();
    // A time in the future comes from a clock that was wrong.
    return at !== null && at <= env.now() && env.now() - at < DISMISS_DAYS * DAY_MS;
  };

  const compute = (): InstallOffer => {
    if (installed) return "installed";
    if (recentlyDismissed()) return "hidden";
    if (deferred !== null) return "prompt";
    return env.hasInstallEvent ? "hidden" : "instructions";
  };
  let offer = compute();
  const refresh = () => {
    const next = compute();
    if (next !== offer) {
      offer = next;
      notify();
    }
  };

  env.listen({
    onPrompt: (event) => {
      deferred = event;
      refresh();
    },
    onInstalled: () => {
      installed = true;
      deferred = null;
      refresh();
    },
  });

  return {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot: () => offer,
    install: async () => {
      const event = deferred;
      if (event === null) return "unavailable";
      deferred = null; // prompt() works once per event
      try {
        await event.prompt();
        const { outcome } = await event.userChoice;
        if (outcome === "dismissed") env.writeDismissedAt(env.now());
        return outcome;
      } finally {
        refresh();
      }
    },
    dismiss: () => {
      env.writeDismissedAt(env.now());
      refresh();
    },
  };
}
