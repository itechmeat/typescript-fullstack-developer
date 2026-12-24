/**
 * Template: the Vite configuration of a client-rendered React app with
 * file-based routes. Place it at the project root as `vite.config.ts`. It
 * is the configuration of the topic `vite` (proxy, preview, source maps)
 * with the router plugin in front; an existing project adds only
 * `routerPlugin` and its line in `plugins`.
 *
 * Dev dependency: `bun add -d @tanstack/router-plugin`.
 *
 * SUBJECT: the API prefix, the port of the backend, the base path.
 * Reading: references/routing/setup-and-files.md,
 * references/routing/deployment.md
 * Checked against Vite 8.4.6, @tanstack/router-plugin 1.170.3,
 * @vitejs/plugin-react 6.4.0, TypeScript 7.1.2.
 */

import { tanstackRouter } from "@tanstack/router-plugin/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// SUBJECT -------------------------------------------------------------------

const API_PREFIX = "/api";
// || and not ??: an empty variable counts as not set.
const API_ORIGIN = process.env.API_ORIGIN || "http://127.0.0.1:3000";
/** The folder of the site the app is served from, with a slash at both ends. */
const BASE = "/";

// ----------------------------------------------------------------------------

/**
 * Writes src/routeTree.gen.ts from the files in src/routes, in `vite` and in
 * `vite build`. Commit that file: `src/router.tsx` imports it, and the type
 * check and the tests run without Vite.
 */
const routerPlugin = tanstackRouter({
  target: "react",
  // Each route's component loads in its own chunk. Off by default in 1.x.
  autoCodeSplitting: true,
  // Imports end in .ts and .tsx like every other import of the project.
  addExtensions: true,
  // New route files start in the style of the formatter.
  quoteStyle: "double",
  semicolons: true,
});

// A plain key is a prefix of the text: "/api" would take the page /api-keys too.
const apiProxy = {
  [`^${API_PREFIX}(?:/|\\?|$)`]: { target: API_ORIGIN, changeOrigin: true },
};

export default defineConfig({
  base: BASE,
  // The router plugin comes first: it splits a route file while it is still
  // JSX, before the React plugin compiles it.
  plugins: [routerPlugin, react()],
  server: { port: 5173, strictPort: true, proxy: apiProxy },
  preview: { port: 4173, strictPort: true, proxy: apiProxy },
  build: { sourcemap: "hidden" },
});
