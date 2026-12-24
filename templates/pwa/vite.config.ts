/**
 * Template: the Vite configuration of a PWA with a TypeScript service
 * worker. Place it at the project root as `vite.config.ts`, or merge the
 * VitePWA block into the config of the topic `vite`.
 *
 * Choices and why (references/pwa/vite-setup.md):
 * - strategies "injectManifest": the service worker is our own file
 *   (src/pwa/sw.ts), type-checked; the plugin only builds it and injects
 *   the precache list. "generateSW" writes a worker we cannot test or read.
 * - registerType "prompt" and injectRegister false: src/pwa/sw-update.ts
 *   registers through "virtual:pwa-register" and asks the user before a
 *   new version takes over.
 * - The manifest comes from src/pwa/manifest.ts, one typed source.
 * - devOptions stay off: a worker in the dev server serves stale code.
 *   Check offline behaviour with `vite build && vite preview`.
 *
 * Checked against Vite 8.4.6, vite-plugin-pwa 2.0.0, @vitejs/plugin-react 6.4.0.
 */

import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";

import { APP_BASE, manifest } from "./src/pwa/manifest.ts";

export default defineConfig({
  base: APP_BASE,
  plugins: [
    react(),
    VitePWA({
      strategies: "injectManifest",
      srcDir: "src/pwa",
      filename: "sw.ts",
      registerType: "prompt",
      injectRegister: false,
      manifest,
      // The manifest icons are precached by the plugin (includeManifestIcons);
      // other public files the offline app needs are listed here. The glob
      // below takes only build output, so no file is listed twice.
      includeAssets: ["favicon.svg"],
      injectManifest: {
        // SUBJECT: what the offline app needs; source maps never.
        globPatterns: ["**/*.{js,css,html,woff2}"],
        globIgnores: ["**/*.map"],
      },
      devOptions: { enabled: false },
    }),
  ],
  server: { port: 5173, strictPort: true },
  preview: { port: 4173, strictPort: true },
  build: { sourcemap: "hidden" },
});
