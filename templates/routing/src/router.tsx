/**
 * Template: the router of the app. Place it at `src/router.tsx`.
 *
 * A function builds it, so the app has one and every test has its own, with
 * its own history and cache.
 *
 * Options that differ from the defaults, and why:
 * 1. `defaultPreload: "intent"`: hovering, focusing or touching a link
 *    starts loading its page. The default loads nothing before the click.
 * 2. `defaultPreloadStaleTime: 0`: the query cache decides what is fresh.
 *    By default the router keeps a preload for 30 seconds and skips the
 *    loader, so the query cache is not asked.
 * 3. `scrollRestoration`: a new page starts at the top, Back returns to the
 *    old position.
 * 4. `defaultStructuralSharing`: a hook with `select` that returns an object
 *    keeps its identity while the content is equal.
 * 5. `search.strict`: search params no schema names are removed.
 * 6. `notFoundMode: "root"`: an address no route matches shows the not-found
 *    page of the app. The default hands it to the nearest matching route;
 *    when that is a page with a `notFoundComponent` of its own and no
 *    `Outlet`, /subjects/s1/typo silently shows the page of s1.
 *
 * SUBJECT: the context, when loaders need more than the query client.
 * Reading: references/routing/setup-and-files.md
 * Checked against @tanstack/react-router 1.172.1.
 */

import type { QueryClient } from "@tanstack/react-query";
import { createRouter, type RouterHistory } from "@tanstack/react-router";

import { NotFound, PageError, Pending } from "./route-states.tsx";
import { routeTree } from "./routeTree.gen.ts";

export function createAppRouter(queryClient: QueryClient, history?: RouterHistory) {
  return createRouter({
    routeTree,
    context: { queryClient },
    // The base path of the build, so links work when the app is not at "/".
    basepath: import.meta.env.BASE_URL,
    defaultPreload: "intent",
    defaultPreloadStaleTime: 0,
    defaultStructuralSharing: true,
    defaultPendingComponent: Pending,
    defaultErrorComponent: PageError,
    defaultNotFoundComponent: NotFound,
    notFoundMode: "root",
    scrollRestoration: true,
    search: { strict: true },
    ...(history === undefined ? {} : { history }),
  });
}

// Every Link, hook and redirect of the app is typed from this one line.
declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
}
