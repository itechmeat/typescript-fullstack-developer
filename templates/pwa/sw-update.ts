/**
 * Template: registration of the service worker and the update flow, as a
 * small store that React reads with useSyncExternalStore. Place it at
 * src/pwa/sw-update.ts. main.tsx creates it once with `registerSW` from
 * the plugin's virtual module "virtual:pwa-register".
 *
 * The flow (references/pwa/service-worker.md):
 * 1. A new version installs and waits. `needRefresh` becomes true; the
 *    update prompt shows. Nothing reloads by itself, so no form input or
 *    unsent write in an open tab is lost.
 * 2. The user accepts: `applyUpdate()` asks the waiting worker to skip
 *    waiting; this page reloads once the new worker controls it. The new
 *    worker controls the other open tabs too. They keep their page and show
 *    the prompt again; until their reload a lazy chunk of the old version can
 *    be missing there.
 * 3. A long-lived tab checks for updates every hour and when it becomes
 *    visible again, but not while offline or while a worker installs.
 *
 * The registration function is a parameter so a unit test can drive the
 * store with a fake; nothing here reads `window` at import time.
 * Checked against vite-plugin-pwa 2.0.0 and TypeScript 7.1.2.
 */

import type { RegisterSWOptions } from "vite-plugin-pwa/types";

export type RegisterSW = (options: RegisterSWOptions) => (reloadPage?: boolean) => Promise<void>;

export interface UpdateState {
  /** The app is cached and starts offline from now on (first install). */
  readonly offlineReady: boolean;
  /** A new version is installed and waits for the user. */
  readonly needRefresh: boolean;
  /** The user accepted; the page is about to reload. */
  readonly updating: boolean;
  /** Registration failed; the app still works online. */
  readonly failed: boolean;
}

export interface UpdateEnvironment {
  readonly isOnline: () => boolean;
  /** Calls back when the page becomes visible; returns an unsubscribe. */
  readonly onVisible: (callback: () => void) => () => void;
  readonly setInterval: (callback: () => void, ms: number) => unknown;
  readonly reload: () => void;
}

export interface UpdateController {
  readonly subscribe: (listener: () => void) => () => void;
  readonly getSnapshot: () => UpdateState;
  readonly applyUpdate: () => Promise<void>;
  readonly dismiss: () => void;
}

// SUBJECT: how often a long-lived tab asks the server for a new worker -------

export const UPDATE_CHECK_MS = 60 * 60 * 1000;

// ----------------------------------------------------------------------------

const INITIAL: UpdateState = {
  offlineReady: false,
  needRefresh: false,
  updating: false,
  failed: false,
};

export function browserEnvironment(): UpdateEnvironment {
  return {
    isOnline: () => navigator.onLine,
    onVisible: (callback) => {
      const handler = () => {
        if (document.visibilityState === "visible") callback();
      };
      document.addEventListener("visibilitychange", handler);
      return () => document.removeEventListener("visibilitychange", handler);
    },
    setInterval: (callback, ms) => window.setInterval(callback, ms),
    reload: () => window.location.reload(),
  };
}

export function createUpdateController(
  registerSW: RegisterSW,
  env: UpdateEnvironment,
): UpdateController {
  let state = INITIAL;
  /** The new worker controls this page already: the user accepted in another tab. */
  let takenOver = false;
  const listeners = new Set<() => void>();
  const set = (change: Partial<UpdateState>) => {
    state = { ...state, ...change };
    for (const listener of listeners) listener();
  };

  const checkForUpdate = (registration: ServiceWorkerRegistration) => {
    if (!env.isOnline() || registration.installing !== null) return;
    registration.update().catch(() => {
      // A failed check (offline, server error) is not an app error: try again later.
    });
  };

  const updateServiceWorker = registerSW({
    immediate: true,
    onNeedRefresh: () => set({ needRefresh: true }),
    // Without this the plugin reloads every open tab, with whatever is typed there.
    onNeedReload: () => {
      if (state.updating) env.reload();
      else {
        takenOver = true;
        set({ needRefresh: true });
      }
    },
    onOfflineReady: () => set({ offlineReady: true }),
    onRegisteredSW: (_url, registration) => {
      if (registration === undefined) return;
      env.setInterval(() => checkForUpdate(registration), UPDATE_CHECK_MS);
      env.onVisible(() => checkForUpdate(registration));
    },
    onRegisterError: () => set({ failed: true }),
  });

  return {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot: () => state,
    applyUpdate: async () => {
      if (!state.needRefresh || state.updating) return;
      set({ updating: true });
      if (takenOver) env.reload();
      else await updateServiceWorker();
    },
    dismiss: () => set({ offlineReady: false, needRefresh: false }),
  };
}
