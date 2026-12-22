/**
 * Template: the entry script named in index.html. Place it at
 * `src/main.tsx`. It checks the public variables before anything renders,
 * so a missing variable fails at once with its name, and it reloads once
 * when a lazy chunk of an older deploy is gone.
 *
 * SUBJECT: the root component and the global stylesheet.
 * Reading: references/vite/env-and-modes.md, references/vite/build.md
 * Checked against Vite 8.4.5, React 19.3, TypeScript 7.1.2.
 */

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { readPublicEnv } from "./client-env.ts";

const env = readPublicEnv(import.meta.env);

// A user still on the previous deploy requests a chunk that no longer
// exists. Reload to get the new HTML, at most once per minute, so a chunk
// that is missing for another reason does not cause a reload loop.
const RELOADED_AT = "vite-preload-reloaded-at";
window.addEventListener("vite:preloadError", (event) => {
  const last = Number(sessionStorage.getItem(RELOADED_AT) ?? "0");
  if (Date.now() - last < 60_000) return;
  sessionStorage.setItem(RELOADED_AT, String(Date.now()));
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
