/**
 * Template: the Vite configuration of a React front end with an API behind
 * the dev server's proxy. Place it at the project root as `vite.config.ts`.
 *
 * It exports an object (not a function), so Vitest and other tools can
 * merge it. Every option written here differs from Vite's default on
 * purpose; the comment says why.
 *
 * How to adapt: edit the SUBJECT block (the API prefix and the port of the
 * backend in development). Delete `codeSplitting` if React is not used.
 *
 * Reading: references/vite/config.md, references/vite/dev-server.md,
 * references/vite/build.md
 * Checked against Vite 8.4.5, @vitejs/plugin-react 6.4.0, TypeScript 7.1.2.
 */

import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// SUBJECT: where the API runs in development ---------------------------------

/** Requests under this path go to the backend, in dev and in preview. */
const API_PREFIX = "/api";
/**
 * The backend in development. The shell may override it:
 * API_ORIGIN=http://127.0.0.1:4000 bun run dev. `||`: an empty variable counts as unset.
 */
const API_ORIGIN = process.env.API_ORIGIN || "http://127.0.0.1:3000";

// ----------------------------------------------------------------------------

const apiProxy = {
  // A plain key is a string prefix and would take /api-docs too.
  [`^${API_PREFIX}(?:[/?]|$)`]: {
    target: API_ORIGIN,
    // The backend sees its own host, as it will behind the production proxy.
    changeOrigin: true,
  },
};

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // A taken port is an error, so the URL in the config is the real one.
    strictPort: true,
    proxy: apiProxy,
  },
  preview: {
    port: 4173,
    strictPort: true,
    proxy: apiProxy,
  },
  build: {
    // Maps for error tracking, without a comment that points browsers at
    // them. Upload them, then delete dist/**/*.map before deploying.
    sourcemap: "hidden",
    rolldownOptions: {
      output: {
        codeSplitting: {
          // React changes rarely: its own chunk stays cached across app releases.
          groups: [{ name: "react", test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ }],
        },
      },
    },
  },
});
