/**
 * Template: environment variables as one Zod schema, read once at startup.
 *
 * Every variable is a string or absent. The schema turns those strings into
 * typed values and the application fails at startup with every problem
 * listed by name, never with a value (a value may be a secret).
 *
 * How to adapt: edit the SUBJECT block. Keep `readEnv` pure (it takes the
 * source as an argument) so tests pass their own values. Read
 * `process.env` nowhere else.
 *
 * Reading: references/zod/coercion-and-defaults.md, references/zod/borders.md
 * Checked against Zod 4.6.7, TypeScript 7.1.2, Bun 1.5.0.
 */

import * as z from "zod";

/** A decimal integer written as text, for ports, sizes and counts. Not z.coerce: "" would become 0. */
const intText = z.string().regex(z.regexes.integer).transform(Number).pipe(z.int());

// SUBJECT: the settings of the application ----------------------------------

export const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  HOST: z.string().min(1).default("127.0.0.1"),
  PORT: intText.pipe(z.int().min(1).max(65_535)).default(3000),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
  /** Optional: absent means the feature is off. */
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }).optional(),
  /** "true", "false", "1", "0", "yes", "no", "on", "off". Not z.coerce.boolean: "false" would be true. */
  SIGNUPS_OPEN: z.stringbool().default(false),
  /** A secret: required, never printed. */
  SESSION_SECRET: z.string().min(32),
});

// ----------------------------------------------------------------------------

export type Env = z.output<typeof EnvSchema>;
export type EnvSource = Readonly<Record<string, string | undefined>>;

export class EnvError extends Error {
  readonly problems: readonly string[];

  constructor(problems: readonly string[]) {
    super(`invalid environment:\n${problems.map((problem) => `  - ${problem}`).join("\n")}`);
    this.name = "EnvError";
    this.problems = problems;
  }
}

/**
 * `NAME=` in a file or a shell gives an empty string. Treat it as unset, so
 * the default applies or the variable is reported as missing.
 */
function withoutEmpty(source: EnvSource): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [name, value] of Object.entries(source)) {
    if (value !== undefined && value.trim() !== "") result[name] = value;
  }
  return result;
}

/** Reads and checks every setting; throws one EnvError naming all problems. */
export function readEnv(source: EnvSource = process.env): Env {
  const result = EnvSchema.safeParse(withoutEmpty(source));
  if (result.success) return result.data;
  // Issues carry no input by default, so no secret reaches the message.
  const problems = result.error.issues.map(
    (issue) => `${issue.path.map(String).join(".") || "(root)"}: ${issue.message}`,
  );
  throw new EnvError(problems);
}
