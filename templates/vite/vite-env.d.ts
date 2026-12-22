/**
 * Template: the public environment variables of the app, typed. Place it
 * at `src/vite-env.d.ts`. It must not contain an `import`, or it becomes a
 * module and these global declarations are ignored.
 *
 * `strictImportMetaEnv` makes every name that is not declared here a type
 * error, so a misspelt name or a server-only key (`import.meta.env.DB_URL`)
 * does not compile. Every value here ends up in the bundle: list only
 * public values, each with the VITE_ prefix.
 *
 * Reading: references/vite/env-and-modes.md
 * Checked against Vite 8.4.5 and TypeScript 7.1.2.
 */

interface ViteTypeOptions {
  strictImportMetaEnv: unknown;
}

// SUBJECT: the public variables, the same keys as in client-env.ts ----------

interface ImportMetaEnv {
  readonly VITE_API_BASE_URL: string;
  readonly VITE_RELEASE: string;
}
