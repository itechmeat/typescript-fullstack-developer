import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { AppRoot } from "./app-root.tsx";

const root = document.getElementById("root");
if (root === null) throw new Error("no #root in index.html");
createRoot(root).render(
  <StrictMode>
    <AppRoot />
  </StrictMode>,
);
