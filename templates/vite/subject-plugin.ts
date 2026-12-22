/**
 * Template: a small project plugin. It serves a virtual module,
 * `virtual:build-info`, with the version, the mode and the build time, so
 * the app can show them without a `define` per value.
 *
 * Place it at `plugins/subject-plugin.ts` (checked by tsconfig.node.json)
 * and add it to vite.config.ts: `plugins: [react(), buildInfo({ version: "1.4.0" })]`.
 * Declare the module for the app, in `src/vite-env.d.ts` or a `.d.ts` next to it:
 *
 *   declare module "virtual:build-info" {
 *     const info: { readonly version: string; readonly mode: string; readonly builtAt: string };
 *     export default info;
 *   }
 *
 * What it shows: hook filters (Rolldown skips the call for other ids), the
 * `\0` prefix of a resolved virtual id, `moduleType: "js"`, and a clock
 * passed in as an option so the output can be made deterministic.
 *
 * How to adapt: edit the SUBJECT block; rename the plugin and the module id.
 * Reading: references/vite/plugins.md
 * Checked against Vite 8.4.5, Rolldown 1.5.1, TypeScript 7.1.2, Bun 1.5.0.
 */

import type { Plugin } from "vite";

// SUBJECT: the module id and what the module exports -------------------------

const PUBLIC_ID = "virtual:build-info";

export interface BuildInfoOptions {
  /** The version to report, for example from the release process. */
  readonly version: string;
  /** The clock. Tests and reproducible builds pass a fixed one. */
  readonly now?: () => Date;
}

export interface BuildInfo {
  readonly version: string;
  readonly mode: string;
  readonly builtAt: string;
}

// ----------------------------------------------------------------------------

const RESOLVED_ID = `\0${PUBLIC_ID}`;

/** Exact match for an id, with regular-expression characters escaped. */
function exactly(id: string): RegExp {
  return new RegExp(`^${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`);
}

export function buildInfo(options: BuildInfoOptions): Plugin {
  const now = options.now ?? (() => new Date());
  let mode = "";

  return {
    name: "subject-build-info",

    configResolved(config) {
      mode = config.mode;
    },

    resolveId: {
      filter: { id: exactly(PUBLIC_ID) },
      handler(id) {
        // The filter is the fast path; the check keeps the hook correct where filters are not applied.
        return id === PUBLIC_ID ? RESOLVED_ID : null;
      },
    },

    load: {
      filter: { id: exactly(RESOLVED_ID) },
      handler(id) {
        if (id !== RESOLVED_ID) return null;
        const info: BuildInfo = { version: options.version, mode, builtAt: now().toISOString() };
        return { code: `export default ${JSON.stringify(info)};`, moduleType: "js" };
      },
    },
  };
}
