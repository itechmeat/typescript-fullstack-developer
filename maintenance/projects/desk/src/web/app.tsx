import { useSyncExternalStore } from "react";

import { ActivityPage } from "./pages/activity-page.tsx";
import { BillingPage } from "./pages/billing-page.tsx";
import { ProjectsPage } from "./pages/projects-page.tsx";

const pages = { "#projects": ProjectsPage, "#activity": ActivityPage, "#billing": BillingPage };

const subscribe = (change: () => void) => {
  window.addEventListener("hashchange", change);
  return () => window.removeEventListener("hashchange", change);
};

export function App() {
  const hash = useSyncExternalStore(subscribe, () => window.location.hash);
  const Page = pages[hash as keyof typeof pages] ?? ProjectsPage;
  return (
    <>
      <nav aria-label="Main">
        <a href="#projects">Projects</a>
        <a href="#activity">Activity</a>
        <a href="#billing">Billing</a>
      </nav>
      <main>
        <Page />
      </main>
    </>
  );
}
