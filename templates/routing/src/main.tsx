/**
 * Template: the entry script of a routed app, named in index.html. Place it
 * at `src/main.tsx`.
 *
 * The router and the query client are created here, outside any component,
 * and share one cache: loaders fill it, components read it. In index.html
 * remove `<title>`: the routes write it (`head`), and a static one stays in
 * the document as a second title.
 *
 * With the session of the topic `auth`, call
 * `onIdentityChange(queryClient, () => router.invalidate())` after the router is
 * created: another tab can change who is signed in.
 *
 * To combine: the check of the public variables and the reload after a
 * missing chunk come from the entry script of the topic `vite`, the error
 * callbacks of `createRoot` from the root of the topic `react`.
 *
 * Reading: references/routing/setup-and-files.md
 * Checked against @tanstack/react-router 1.172.1, React 19.3.1.
 */

import { QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { createQueryClient } from "./query-client.ts";
import { createAppRouter } from "./router.tsx";

const queryClient = createQueryClient();
const router = createAppRouter(queryClient);

const container = document.getElementById("root");
if (container === null) throw new Error("index.html has no element with id root");

createRoot(container).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
);
