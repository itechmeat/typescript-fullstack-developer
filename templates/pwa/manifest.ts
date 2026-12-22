/**
 * Template: the web app manifest as a typed object. Place it at
 * src/pwa/manifest.ts; vite.config.ts passes it to the PWA plugin, which
 * writes dist/manifest.webmanifest and the <link rel="manifest"> tag.
 *
 * Rules kept here (references/pwa/manifest.md):
 * - `id` is set once and never changes: it is the identity of every
 *   installed copy. Changing it creates a second app on users' devices.
 * - `start_url`, every shortcut, the share target and the file handlers
 *   lie inside `scope`; a URL outside it opens with browser UI.
 * - Icons: 192 and 512 pixel PNGs with purpose "any", and a separate
 *   maskable 512 icon whose artwork sits inside the central 80 percent.
 * - The files under public/ must have the pixel sizes written here:
 *   run scripts/pwa/manifest-audit.ts on the build. No template ships them;
 *   scripts/pwa/placeholder-images.ts makes placeholders until the art exists.
 *
 * How to adapt: edit the SUBJECT block. Delete a member you do not use
 * rather than leaving a placeholder in it.
 * Checked against vite-plugin-pwa 2.0.0 and TypeScript 7.1.2.
 */

import type { ManifestOptions } from "vite-plugin-pwa";

// SUBJECT: the app -----------------------------------------------------------

/** The path the app lives under. Must equal Vite's `base`. */
export const APP_BASE = "/";

export const manifest = {
  id: APP_BASE,
  name: "Subject Tracker",
  short_name: "Subjects",
  description: "Track subjects, also without a connection.",
  lang: "en",
  dir: "ltr",
  start_url: APP_BASE,
  scope: APP_BASE,
  display: "standalone",
  theme_color: "#1f4e79",
  background_color: "#ffffff",
  icons: [
    { src: `${APP_BASE}icons/icon-192.png`, sizes: "192x192", type: "image/png", purpose: "any" },
    { src: `${APP_BASE}icons/icon-512.png`, sizes: "512x512", type: "image/png", purpose: "any" },
    {
      src: `${APP_BASE}icons/icon-maskable-512.png`,
      sizes: "512x512",
      type: "image/png",
      purpose: "maskable",
    },
  ],
  screenshots: [
    {
      src: `${APP_BASE}screenshots/wide.png`,
      sizes: "1280x800",
      type: "image/png",
      form_factor: "wide",
      label: "The subject list",
    },
    {
      src: `${APP_BASE}screenshots/narrow.png`,
      sizes: "750x1334",
      type: "image/png",
      form_factor: "narrow",
      label: "The subject list",
    },
  ],
  shortcuts: [{ name: "New subject", url: `${APP_BASE}subjects/new` }],
  share_target: {
    action: `${APP_BASE}share`,
    method: "GET",
    params: { title: "title", text: "text", url: "url" },
  },
  launch_handler: { client_mode: ["navigate-existing", "auto"] },
} satisfies Partial<ManifestOptions>;

// ----------------------------------------------------------------------------

/** The URLs a manifest member opens, for the scope check in the test. */
export function urlsThatMustBeInScope(m: typeof manifest): string[] {
  return [m.start_url, m.share_target.action, ...m.shortcuts.map((s) => s.url)];
}
