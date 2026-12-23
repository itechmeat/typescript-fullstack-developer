/**
 * Template: the words of the offline indicator, kept out of the component
 * file so that it exports components only (React Fast Refresh). Place it at
 * src/pwa/connectivity-text.ts.
 *
 * Words are about the user's data, not the network: "saved on this
 * device, not sent yet" instead of "offline". Refused writes come first,
 * never hidden.
 *
 * SUBJECT: the wording in describe(), in the language of the app.
 * Checked against TypeScript 7.1.2.
 */

import type { ConnectivityState } from "./connectivity.ts";

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function describe(state: ConnectivityState): {
  readonly kind: string;
  readonly text: string;
} {
  if (state.storage === "failed")
    return { kind: "no-storage", text: "Changes cannot be saved on this device." };
  if (state.storage === "blocked")
    return { kind: "no-storage", text: "Close the other tabs of this app to save changes." };
  if (state.storage === "closed")
    return { kind: "no-storage", text: "Reload this page to save changes." };
  if (!state.known)
    return state.online ? { kind: "unknown", text: "" } : { kind: "offline", text: "Offline." };
  if (state.rejected > 0)
    return {
      kind: "rejected",
      text: `${plural(state.rejected, "change was", "changes were")} not accepted. Review them.`,
    };
  if ((state.lastStop === "sign-in" || state.lastStop === "other-user") && state.pending > 0)
    return {
      kind: "sign-in",
      text: "Sign in again to send your changes. They are kept on this device.",
    };
  if (!state.online && state.pending > 0)
    return {
      kind: "offline",
      text: `Offline. ${plural(state.pending, "change is", "changes are")} saved on this device, not sent yet.`,
    };
  if (!state.online)
    return { kind: "offline", text: "Offline. Changes you make are kept on this device." };
  if (state.sending && state.pending > 0)
    return { kind: "sending", text: `Sending ${plural(state.pending, "change", "changes")}.` };
  if (state.pending > 0)
    return {
      kind: "pending",
      text: `${plural(state.pending, "change is", "changes are")} waiting to be sent.`,
    };
  return { kind: "saved", text: "All changes saved." };
}
