import { createRoot } from "react-dom/client";
import { registerSW } from "virtual:pwa-register";

import { ReportForm } from "./ReportForm.tsx";

registerSW();

const root = document.querySelector("#root");
if (root !== null) createRoot(root).render(<ReportForm />);
