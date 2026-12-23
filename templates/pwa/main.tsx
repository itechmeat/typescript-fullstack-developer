/**
 * Template: the entry script of a PWA. Place it at src/main.tsx.
 * It creates the update controller, the outbox and the connectivity store
 * once, outside React, and hands them to the components. The page renders
 * without waiting for IndexedDB, which can be refused or held by another tab.
 * Checked against React 19.3.1, vite-plugin-pwa 2.0.0, TypeScript 7.1.2.
 */

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { registerSW } from "virtual:pwa-register";

import { browserConnectivity, createConnectivity } from "./pwa/connectivity.ts";
import { OfflineIndicator } from "./pwa/OfflineIndicator.tsx";
import { nobodySignsIn, sessionUser } from "./pwa/outbox-session.ts";
import { openOutbox } from "./pwa/outbox.ts";
import { browserEnvironment, createUpdateController } from "./pwa/sw-update.ts";
import { UpdatePrompt } from "./pwa/UpdatePrompt.tsx";

const updates = createUpdateController(registerSW, browserEnvironment());
const connectivity = createConnectivity(openOutbox, browserConnectivity(), {
  sessionUser,
});
// SUBJECT: with sign-in, tell it who is signed in, and null for nobody, at every change of the
// session query, and at an offline start the user noted last. The lines:
// references/pwa/offline-data.md, "Whose write it is".
if (sessionUser === nobodySignsIn) connectivity.showOwner(null);

const root = document.getElementById("root");
if (root === null) throw new Error("index.html has no #root");

createRoot(root).render(
  <StrictMode>
    <header>
      <OfflineIndicator connectivity={connectivity} />
    </header>
    <main>{/* SUBJECT: the app */}</main>
    <UpdatePrompt controller={updates} />
  </StrictMode>,
);
