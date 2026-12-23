import { createRouter, RouterProvider } from "@tanstack/react-router";
import { createRoot } from "react-dom/client";

import { routeTree } from "./routeTree.gen.ts";
import { session } from "./session.ts";

const router = createRouter({ routeTree, context: { session } });

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}

const root = document.querySelector("#root");
if (root !== null) createRoot(root).render(<RouterProvider router={router} />);
