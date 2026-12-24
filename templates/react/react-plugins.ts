/**
 * Template: the React plugins of a Vite config, with the React Compiler on.
 * Place it next to `vite.config.ts` and spread it into `plugins`:
 *
 *   import { reactPlugins } from "./react-plugins.ts";
 *   export default defineConfig({ plugins: [...reactPlugins()] });
 *
 * Needs: `bun add -d @vitejs/plugin-react @rolldown/plugin-babel @babel/core@7` and the
 * compiler pinned to an exact version (`bun add -d -E babel-plugin-react-compiler`).
 * With Babel 8 the compiler 1.0.0 skips every component that has a default value in a
 * destructuring, without a message.
 *
 * Why Babel: in @vitejs/plugin-react 6 the inline `babel` option is gone and
 * the compiler runs through `@rolldown/plugin-babel` with the preset the
 * React plugin exports. The plugin's own `compiler` option is marked
 * experimental in 6.4.0 and needs another package; do not use it as the default.
 *
 * SUBJECT: compiler options. The defaults are right for a React 19 app:
 * `compilationMode: "infer"`, `panicThreshold: "none"` (a component the
 * compiler cannot handle is left as written, the build does not fail).
 *
 * Reading: references/react/compiler.md
 * Checked against Vite 8.4.6, @vitejs/plugin-react 6.4.0,
 * @rolldown/plugin-babel 0.3.2, @babel/core 7.29.21, babel-plugin-react-compiler 1.0.0.
 */

import babel from "@rolldown/plugin-babel";
import react, { reactCompilerPreset } from "@vitejs/plugin-react";
import type { PluginOption } from "vite";

export function reactPlugins(): PluginOption[] {
  return [
    react(),
    babel({
      // SUBJECT: pass options here only with a reason, e.g. reactCompilerPreset({ compilationMode: "annotation" })
      presets: [reactCompilerPreset()],
    }),
  ];
}
