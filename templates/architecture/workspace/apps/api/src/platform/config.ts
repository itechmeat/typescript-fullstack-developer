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

/** A decimal integer written as text. Not z.coerce: it reads "" as 0 and "0x10" as 16. */
const intText = z.string().regex(z.regexes.integer).transform(Number).pipe(z.int());

const Schema = z.object({
  HOST: z.string().min(1).default("127.0.0.1"),
  PORT: intText.pipe(z.int().min(0).max(65_535)).default(3000),
  /** Time budget of one request in milliseconds. Bun closes a silent connection after 255 s at the latest. */
  REQUEST_TIMEOUT_MS: intText.pipe(z.int().positive().max(250_000)).default(10_000),
  // SUBJECT: the settings of the project. A secret has no default.
});

export type Config = z.output<typeof Schema>;

/** `NAME=` gives an empty string: treat it as unset, so that the default applies. */
function withoutEmpty(
  source: Readonly<Record<string, string | undefined>>,
): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [name, value] of Object.entries(source)) {
    if (value !== undefined && value.trim() !== "") result[name] = value;
  }
  return result;
}

/** Throws with every bad variable named. Values are never printed. */
export function readConfig(
  source: Readonly<Record<string, string | undefined>> = process.env,
): Config {
  const result = Schema.safeParse(withoutEmpty(source));
  if (result.success) return result.data;
  const problems = result.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`);
  throw new Error(`Invalid configuration:\n  ${problems.join("\n  ")}`);
}
