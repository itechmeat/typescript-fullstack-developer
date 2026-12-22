/**
 * Template: the one module that knows the environment. `main.ts` calls it
 * once; everything else receives values as parameters.
 *
 * A flag has an owner and an end: write both next to it, and delete the flag
 * and the losing branch in one change.
 *
 * How to adapt: edit the SUBJECT block.
 * Reading: references/architecture/configuration.md
 */
import * as z from "zod";

const Schema = z.object({
  HOST: z.string().min(1).default("127.0.0.1"),
  PORT: z.coerce.number().int().min(0).max(65_535).default(3000),
  /** Time budget of one request in milliseconds. */
  REQUEST_TIMEOUT_MS: z.coerce.number().int().positive().default(10_000),
  // SUBJECT: the settings of the project. A secret has no default.
});

export type Config = z.output<typeof Schema>;

/** Throws with every bad variable named. Values are never printed. */
export function readConfig(
  source: Readonly<Record<string, string | undefined>> = process.env,
): Config {
  const result = Schema.safeParse(source);
  if (result.success) return result.data;
  const problems = result.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`);
  throw new Error(`Invalid configuration:\n  ${problems.join("\n  ")}`);
}
