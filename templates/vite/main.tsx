/**
 * Template: the entry script named in index.html. Place it at
 * `src/main.tsx`. It checks the public variables before anything renders,
 * and it reloads once when a lazy chunk of an older deploy is gone.
 *
 * Set VITE_API_BASE_URL=/api and VITE_RELEASE=dev in `.env` first. The check
 * runs in the browser: without them the build passes and the page stays blank
 * with the names in the console, so open the built page before a deploy.
 *
 * SUBJECT: the root component and the global stylesheet.
 * Reading: references/vite/env-and-modes.md, references/vite/build.md
 * Checked against Vite 8.4.5, React 19.3, TypeScript 7.1.2.
 */

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { readPublicEnv } from "./client-env.ts";

// SUBJECT: the keys of client-env.ts, one by one. The whole `import.meta.env`
// would put every VITE_ variable of the build machine into the bundle.
const env = readPublicEnv({
  VITE_API_BASE_URL: import.meta.env.VITE_API_BASE_URL,
  VITE_RELEASE: import.meta.env.VITE_RELEASE,
});

// A user still on the previous deploy requests a chunk that no longer
// exists. Reload to get the new HTML, at most once per minute, so a chunk
// that is missing for another reason does not cause a reload loop. A reload
// discards unsaved input, and offline it would replace the running app with
// the error page of the browser: there the failed import reaches the app.
const RELOADED_AT = "vite-preload-reloaded-at";
window.addEventListener("vite:preloadError", (event) => {
  if (!navigator.onLine) return;
  try {
    const age = Date.now() - Number(sessionStorage.getItem(RELOADED_AT) ?? "0");
    // A negative age means that the clock was set back.
    if (age >= 0 && age < 60_000) return;
    sessionStorage.setItem(RELOADED_AT, String(Date.now()));
  } catch {
    // Without storage a loop cannot be excluded, so do not reload.
    return;
  }
  event.preventDefault();
  window.location.reload();
});

const container = document.getElementById("root");
if (container === null) throw new Error("index.html has no element with id root");

// SUBJECT: the root component, imported from its own module. A component
// declared in this file gets no fast refresh, because the file has no exports.
createRoot(container).render(
  <StrictMode>
    <p>Release {env.VITE_RELEASE}</p>
  </StrictMode>,
);
