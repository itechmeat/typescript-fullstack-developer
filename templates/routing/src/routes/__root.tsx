/**
 * Template: the root route: the frame around every page and the type of the
 * context that all loaders and guards receive.
 *
 * SUBJECT: the name of the app and the navigation.
 * Reading: references/routing/layouts-and-modals.md,
 * references/routing/focus-scroll-title.md
 */

import type { QueryClient } from "@tanstack/react-query";
import { createRootRouteWithContext, HeadContent, Link, Outlet } from "@tanstack/react-router";

import { usePageFocus } from "#app/page-focus.ts";

import styles from "#app/root-layout.module.css";

interface RouterContext {
  readonly queryClient: QueryClient;
}

// Two calls: the first takes the type, the second the options.
export const Route = createRootRouteWithContext<RouterContext>()({
  // The title of a page whose route sets none.
  head: () => ({ meta: [{ title: "Subjects app" }] }),
  component: RootLayout,
});

function RootLayout() {
  usePageFocus();
  return (
    <>
      <HeadContent />
      <a className={styles.skip} href="#main">
        Skip to the content
      </a>
      <header className={styles.header}>
        <nav aria-label="Main">
          <ul className={styles.nav}>
            <li>
              <Link to="/" activeOptions={{ exact: true }}>
                Start
              </Link>
            </li>
            <li>
              <Link to="/subjects">Subjects</Link>
            </li>
          </ul>
        </nav>
      </header>
      <main id="main" tabIndex={-1} className={styles.main}>
        <Outlet />
      </main>
    </>
  );
}
