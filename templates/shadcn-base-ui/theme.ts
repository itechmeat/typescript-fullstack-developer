/**
 * Template: the light, dark and system theme of the app. A choice of light
 * or dark puts the class `light` or `dark` on <html>; "system" puts none.
 * The token file of the topic css (templates/css/tokens.css) maps the class
 * to color-scheme, every colour token is one light-dark(), and with no class
 * the page follows the device by itself. No token is redefined here.
 *
 * Why not a provider with an effect: an effect runs after the first paint,
 * so the page flashes light before it turns dark. The first paint is set by
 * theme-script.html, which runs the same rule before React loads; this
 * module keeps it in step afterwards, and `useTheme` re-renders when the
 * device setting changes while the choice is "system".
 *
 * SUBJECT: STORAGE_KEY (keep it equal to the key in theme-script.html).
 * Reading: references/shadcn-base-ui/tokens-and-themes.md
 * Checked against React 19.3.1 and TypeScript 7.1.2.
 */
import { useSyncExternalStore } from "react";

export const themeChoices = ["light", "dark", "system"] as const;
export type ThemeChoice = (typeof themeChoices)[number];
export type ResolvedTheme = "light" | "dark";

// SUBJECT -------------------------------------------------------------------
export const STORAGE_KEY = "theme";
// ---------------------------------------------------------------------------

const DARK_QUERY = "(prefers-color-scheme: dark)";

/** A stored value is untrusted text: anything unknown means "system". */
export function parseThemeChoice(stored: string | null): ThemeChoice {
  return themeChoices.find((choice) => choice === stored) ?? "system";
}

export function resolveTheme(choice: ThemeChoice, systemPrefersDark: boolean): ResolvedTheme {
  if (choice === "system") return systemPrefersDark ? "dark" : "light";
  return choice;
}

/** The part of <html> this module writes to. */
export interface ThemeRoot {
  readonly classList: { toggle(token: string, force?: boolean): boolean };
}

/** The class of an explicit choice; none for "system". */
export function applyTheme(root: ThemeRoot, choice: ThemeChoice): void {
  root.classList.toggle("dark", choice === "dark");
  root.classList.toggle("light", choice === "light");
}

// Run time: one store for the whole app, read with useSyncExternalStore.

const listeners = new Set<() => void>();
let current: ThemeChoice | undefined;

// Blocked storage throws on every access: then nothing is stored and the choice
// lasts until the page is left.
function readStored(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

function readChoice(): ThemeChoice {
  current ??= parseThemeChoice(readStored());
  return current;
}

function readSystemPrefersDark(): boolean {
  return window.matchMedia(DARK_QUERY).matches;
}

function sync(): void {
  applyTheme(document.documentElement, readChoice());
  for (const listener of listeners) listener();
}

// One listener on the media query while any component listens, none after. Each
// call of matchMedia returns a new object, so the one that listens is kept.
let deviceQuery: MediaQueryList | undefined;

function subscribe(listener: () => void): () => void {
  if (listeners.size === 0) {
    deviceQuery = window.matchMedia(DARK_QUERY);
    deviceQuery.addEventListener("change", sync);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) deviceQuery?.removeEventListener("change", sync);
  };
}

export function setThemeChoice(choice: ThemeChoice): void {
  current = choice;
  try {
    localStorage.setItem(STORAGE_KEY, choice);
  } catch {
    // Blocked or full: the choice still holds for this page.
  }
  sync();
}

/** The choice this page holds (one made in another tab shows after a reload) and the theme in effect now. */
export function useTheme(): { readonly choice: ThemeChoice; readonly theme: ResolvedTheme } {
  const choice = useSyncExternalStore(subscribe, readChoice, () => "system" as const);
  const dark = useSyncExternalStore(subscribe, readSystemPrefersDark, () => false);
  return { choice, theme: resolveTheme(choice, dark) };
}
