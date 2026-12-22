/**
 * Template: types for the service worker program that TypeScript 7.1.2's
 * "webworker" lib does not declare. Place it at src/pwa/sw-env.d.ts; only
 * tsconfig.sw.json includes it.
 *
 * Reading: references/pwa/vite-setup.md
 * Checked against TypeScript 7.1.2 and Workbox 7.4.1.
 * SUBJECT: declare only the APIs the worker uses.
 */

/** Background Synchronization: Chromium only. */
interface SyncEvent extends ExtendableEvent {
  readonly tag: string;
  /** True on the last attempt the browser will make for this tag. */
  readonly lastChance: boolean;
}

interface SyncManager {
  register(tag: string): Promise<void>;
  getTags(): Promise<string[]>;
}

interface ServiceWorkerRegistration {
  readonly sync?: SyncManager;
}

interface ServiceWorkerGlobalScopeEventMap {
  sync: SyncEvent;
}
