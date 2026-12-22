/**
 * Template: the entry of the front end. It mounts the application and holds
 * no logic. The topic vite adds the check of public variables and the reload
 * after a deploy (`templates/vite/main.tsx`), the topic routing the router.
 */
import { App } from "./App.tsx";
import { renderApp } from "./shared/app-root.tsx";

const container = document.getElementById("root");
if (container === null) throw new Error("index.html has no element with id root");
renderApp(container, <App />);
