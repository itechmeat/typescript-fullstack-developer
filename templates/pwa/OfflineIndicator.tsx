/**
 * Template: tells the user the truth about their data. Place it at
 * src/pwa/OfflineIndicator.tsx, in the header of the app; the words come
 * from connectivity-text.ts.
 *
 * The text is in a polite live region: an <output> element (role status)
 * with aria-live="polite" stated as well, for engines that do not treat
 * <output> as live on their own. Colour is never the only signal.
 *
 * Checked against React 19.3.1 and TypeScript 7.1.2.
 */

import { useSyncExternalStore } from "react";

import { describe } from "./connectivity-text.ts";
import type { Connectivity } from "./connectivity.ts";

import styles from "./pwa-prompts.module.css";

export function OfflineIndicator({ connectivity }: { readonly connectivity: Connectivity }) {
  const state = useSyncExternalStore(
    connectivity.subscribe,
    connectivity.getSnapshot,
    connectivity.getSnapshot,
  );
  const { kind, text } = describe(state);
  return (
    <output aria-live="polite" className={styles.status} data-status={kind}>
      {text}
    </output>
  );
}
