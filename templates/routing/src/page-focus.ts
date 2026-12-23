/**
 * Template: focus after a navigation. Place it at `src/page-focus.ts` and
 * call `usePageFocus()` once, in the root route.
 *
 * A browser that loads a page starts reading it from the top. A client-side
 * navigation does not: focus stays on a link that may be gone, and a screen
 * reader says nothing. Moving focus to the `<h1>` of the new page makes it
 * read the heading, and Tab continues from there. That is the whole
 * announcement: a live region next to it would say the page twice.
 *
 * Only a new path moves focus. A change of the search params (a filter, a
 * page number) or of the hash leaves focus where the user is working. A link
 * that turns `disabled` needs a `tabIndex` to keep it.
 *
 * Every page has one `<h1 tabIndex={-1}>`.
 * Reading: references/routing/focus-scroll-title.md
 * Checked against @tanstack/react-router 1.172.1.
 */

import { useRouter } from "@tanstack/react-router";
import { useEffect } from "react";

export function usePageFocus(): void {
  const router = useRouter();
  useEffect(
    () =>
      router.subscribe("onRendered", ({ fromLocation, pathChanged }) => {
        // No `fromLocation`: the first page. The browser handles that one.
        if (fromLocation === undefined || !pathChanged) return;
        // The router sets the scroll position; focus must not move it.
        document.querySelector<HTMLElement>("main h1")?.focus({ preventScroll: true });
      }),
    [router],
  );
}
