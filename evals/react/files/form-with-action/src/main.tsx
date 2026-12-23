import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "react-dom/client";

import { ProjectsPage } from "./projects/ProjectsPage.tsx";

const root = document.querySelector("#root");
if (root !== null) {
  createRoot(root).render(
    <QueryClientProvider client={new QueryClient()}>
      <ProjectsPage />
    </QueryClientProvider>,
  );
}
