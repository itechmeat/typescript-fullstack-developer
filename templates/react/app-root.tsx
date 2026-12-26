/**
 * Template: mounting the React tree. Call `renderApp` once from the entry
 * script (`src/main.tsx`) with the root element and the app.
 *
 * What it sets up, and why:
 * 1. `StrictMode`: in development React renders twice and runs every Effect
 *    setup, cleanup, setup once more, so impure renders and Effects without
 *    cleanup show up at once instead of in production.
 * 2. One `QueryClient` for the life of the page, created outside any
 *    component, so a suspended first render cannot throw it away.
 * 3. The three error callbacks of `createRoot`. Every error React sees ends
 *    in `reportError` exactly once: errors caught by an error boundary,
 *    errors no boundary caught (the tree is gone), and errors React recovered
 *    from by itself.
 *
 * SUBJECT: `reportError` (send to the error tracker of the project).
 * Reading: references/react/async-rendering.md, references/react/data-fetching.md
 * Checked against React 19.3.1, @tanstack/react-query 5.108.10.
 */

import { QueryClientProvider } from "@tanstack/react-query";
import { StrictMode, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";

import { createQueryClient } from "./query-client.ts";

export type ErrorKind = "caught" | "uncaught" | "recoverable";

/** What the root callbacks pass. Their own type is narrower than `ErrorInfo` of class components. */
export interface RootErrorInfo {
  readonly componentStack?: string | undefined;
}

// SUBJECT -------------------------------------------------------------------

/** Replace the body with the call to the error tracker. Keep it synchronous and never throwing. */
export function reportError(kind: ErrorKind, error: unknown, info: RootErrorInfo): void {
  console.error(`[${kind}]`, error, info.componentStack ?? "");
}

// ----------------------------------------------------------------------------

export function renderApp(
  container: HTMLElement,
  app: ReactNode,
  report: typeof reportError = reportError,
): Root {
  const queryClient = createQueryClient();
  const root = createRoot(container, {
    onCaughtError: (error, info) => report("caught", error, info),
    onUncaughtError: (error, info) => report("uncaught", error, info),
    onRecoverableError: (error, info) => report("recoverable", error, info),
  });
  root.render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>{app}</QueryClientProvider>
    </StrictMode>,
  );
  return root;
}
