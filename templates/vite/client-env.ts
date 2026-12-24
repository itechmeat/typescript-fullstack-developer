/**
 * Template: the public environment variables of a Vite app, parsed once at
 * startup. Place it at `src/client-env.ts` and call it from the entry:
 *
 *   const env = readPublicEnv({
 *     VITE_API_BASE_URL: import.meta.env.VITE_API_BASE_URL,
 *     VITE_RELEASE: import.meta.env.VITE_RELEASE,
 *   });
 *
 * Name each key: the whole `import.meta.env` puts every VITE_ variable of the
 * build machine into the bundle. Every key is public. A key without the VITE_
 * prefix never arrives, so the module refuses such a schema when it is
 * imported: `bun run test` fails, the type check and the build do not. Secrets
 * belong on the server, never here.
 *
 * How to adapt: edit the SUBJECT block and keep `vite-env.d.ts` in step.
 * Keep `readPublicEnv` pure (it takes the source as an argument) so tests
 * pass their own values.
 *
 * Reading: references/vite/env-and-modes.md; schema rules: the topic `zod`.
 * Checked against Vite 8.4.6, Zod 4.6.7, TypeScript 7.1.2, Bun 1.5.0.
 */

import * as z from "zod";

/** The prefix Vite exposes to client code (the default `envPrefix`). */
export const PUBLIC_PREFIX = "VITE_";

// SUBJECT: the public settings of the app ------------------------------------

export const PublicEnvSchema = z.object({
  /**
   * Where the API is: a path on the same origin ("/api") or a full URL. A
   * browser reads "/\\host" and "/<tab>/host" as "//host", another origin.
   */
  VITE_API_BASE_URL: z.union([
    z.string().regex(/^\/[^/\\\s][^\\\s]*$/),
    z.url({ protocol: /^https?$/ }),
  ]),
  /** The release shown in the footer and sent with error reports. */
  VITE_RELEASE: z.string().min(1),
});

// ----------------------------------------------------------------------------

export type PublicEnv = z.output<typeof PublicEnvSchema>;
/**
 * The values of `import.meta.env` or a plain record. `object`, not a record type: under
 * `strictImportMetaEnv` the `ImportMetaEnv` interface has no index signature.
 */
export type PublicEnvSource = object;

export class PublicEnvError extends Error {
  readonly problems: readonly string[];

  constructor(problems: readonly string[]) {
    super(`invalid public environment:\n${problems.map((problem) => `  - ${problem}`).join("\n")}`);
    this.name = "PublicEnvError";
    this.problems = problems;
  }
}

/** Keys of the schema that Vite would never put into `import.meta.env`. */
export function keysWithoutPrefix(schema: z.ZodObject = PublicEnvSchema): readonly string[] {
  return Object.keys(schema.shape).filter((key) => !key.startsWith(PUBLIC_PREFIX));
}

const unreachable = keysWithoutPrefix();
if (unreachable.length > 0) {
  throw new PublicEnvError(
    unreachable.map((key) => `${key}: no ${PUBLIC_PREFIX} prefix, Vite never exposes it`),
  );
}

/**
 * Parses the public variables. Throws `PublicEnvError` naming every bad key;
 * the message carries names only, never values.
 */
export function readPublicEnv(source: PublicEnvSource): PublicEnv {
  const result = PublicEnvSchema.safeParse(source);
  if (result.success) return result.data;
  throw new PublicEnvError(
    result.error.issues.map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`),
  );
}
