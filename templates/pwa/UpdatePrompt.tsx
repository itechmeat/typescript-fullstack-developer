/**
 * Template: the update and offline-ready prompt. Place it at
 * src/pwa/UpdatePrompt.tsx and render it once near the root.
 *
 * Accessibility (references/pwa/testing-and-quality.md):
 * - The message is a polite live region: an <output> element (role status)
 *   with aria-live="polite" stated as well. It is announced without
 *   stealing focus, so a user in the middle of typing is not interrupted.
 *   It is rendered empty from the start: a region that appears together
 *   with its text is often not announced.
 * - The buttons sit next to the region, not in it, so the announcement is
 *   the message alone.
 * - Not a modal and no timer: the user reloads when the work is saved.
 * - Real buttons with words that say what happens.
 *
 * SUBJECT: the wording, in the language of the app.
 * Checked against React 19.3.1 and TypeScript 7.1.2.
 */

import { useSyncExternalStore } from "react";

import type { UpdateController } from "./sw-update.ts";

import styles from "./pwa-prompts.module.css";

export function UpdatePrompt({ controller }: { readonly controller: UpdateController }) {
  const state = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
    controller.getSnapshot,
  );
  const visible = state.needRefresh || state.offlineReady;
  const message = state.needRefresh
    ? "A new version is ready. Reload to use it; your saved work stays."
    : state.offlineReady
      ? "The app now also works without a connection."
      : "";
  return (
    <div className={visible ? styles.banner : undefined}>
      <output aria-live="polite" className={styles.message}>
        {message}
      </output>
      {state.needRefresh ? (
        <div className={styles.actions}>
          <button
            type="button"
            className={styles.button}
            disabled={state.updating}
            onClick={() => void controller.applyUpdate()}
          >
            {state.updating ? "Reloading" : "Reload"}
          </button>
          <button
            type="button"
            className={styles.button}
            disabled={state.updating}
            onClick={controller.dismiss}
          >
            Later
          </button>
        </div>
      ) : state.offlineReady ? (
        <button type="button" className={styles.button} onClick={controller.dismiss}>
          OK
        </button>
      ) : null}
    </div>
  );
}
