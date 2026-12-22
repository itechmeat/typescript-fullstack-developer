/**
 * Template: types for page code that TypeScript 7.1.2's "dom" lib does not
 * declare. Place it at src/pwa/pwa-dom.d.ts; both the app program and the
 * test program include it.
 *
 * Every API here is missing from at least one engine: always detect it
 * before use ("sync" in registration, "BeforeInstallPromptEvent" in window).
 * Reading: references/pwa/vite-setup.md
 * Checked against TypeScript 7.1.2.
 * SUBJECT: declare only the APIs the code uses; delete the rest.
 */

/** Chromium only: fired when the page meets the install criteria. */
interface BeforeInstallPromptEvent extends Event {
  readonly platforms: readonly string[];
  readonly userChoice: Promise<{
    readonly outcome: "accepted" | "dismissed";
    readonly platform: string;
  }>;
  prompt(): Promise<void>;
}

/** Background Synchronization: Chromium only. */
interface SyncManager {
  register(tag: string): Promise<void>;
  getTags(): Promise<string[]>;
}

interface ServiceWorkerRegistration {
  readonly sync?: SyncManager;
}

interface WindowEventMap {
  beforeinstallprompt: BeforeInstallPromptEvent;
}

interface Navigator {
  /** Safari on iOS and iPadOS: true when started from the Home Screen. */
  readonly standalone?: boolean;
}
