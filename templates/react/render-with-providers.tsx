/**
 * Template: the render helper of component tests. Each test gets a new
 * QueryClient without retries, so no cached answer and no retry delay
 * leaks from one test into the next.
 *
 * Use it instead of `render` from `vitest-browser-react` for every component
 * that reads server data. Add other providers of the app here (theme,
 * router) so tests render what users see.
 *
 * SUBJECT: the providers. Reading: references/react/testing.md
 * Checked against vitest-browser-react 2.3.0 and @tanstack/react-query 5.108.10.
 */

import { QueryClientProvider, type QueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { render } from "vitest-browser-react";

import { createTestQueryClient } from "./query-client.ts";

export async function renderWithProviders(
  ui: ReactNode,
  client: QueryClient = createTestQueryClient(),
) {
  const screen = await render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
  return { ...screen, client };
}

/** A JSON answer for `vi.stubGlobal("fetch", ...)`. */
export function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}
