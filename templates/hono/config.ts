/**
 * Template: the settings of the API, parsed once at startup with a schema.
 *
 * On Bun, `c.env` is the Bun server object, not the environment: never
 * declare settings as `Bindings` and never read `process.env` inside a
 * handler. Parse here, fail at startup with every problem listed, and pass
 * the typed result into `createApp()`.
 *
 * How to adapt: edit the SUBJECT block. Keep `readConfig` pure (it takes the
 * source as an argument) so tests pass their own values.
 *
 * Reading: references/hono/serving-on-bun.md
 */
import * as z from "zod";

/** "a,b , c" -> ["a", "b", "c"]; empty items are dropped. */
const list = z.string().transform((value) =>
  value
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item !== ""),
);

/** A decimal integer written as text. Not z.coerce: it reads "" as 0 and "0x10" as 16. */
const intText = z.string().regex(z.regexes.integer).transform(Number).pipe(z.int());

/** An Origin header has no path, so "https://app.example/" would never match one. */
const origin = z
  .url({ protocol: /^https?$/ })
  .refine((url) => URL.parse(url)?.origin === url, "Not an origin: scheme, host and port only");

// SUBJECT: the settings --------------------------------------------------------

const Schema = z.object({
  PORT: intText.pipe(z.int().min(0).max(65_535)).default(3000),
  HOST: z.string().min(1).default("127.0.0.1"),
  /** Origins of the browser apps that call the API with credentials. */
  CORS_ORIGINS: list.pipe(z.array(origin).min(1)),
  JWT_SECRET: z.string().min(32),
  JWT_ISSUER: z.string().min(1),
  JWT_AUDIENCE: z.string().min(1),
  /** Largest accepted request body in bytes. */
  BODY_LIMIT: intText.pipe(z.int().positive()).default(1024 * 1024),
  /** Time budget of one API request in milliseconds; below the 255 s of Bun's idleTimeout. */
  REQUEST_TIMEOUT_MS: intText.pipe(z.int().positive().max(250_000)).default(10_000),
});

// ------------------------------------------------------------------------------

export type Config = z.output<typeof Schema>;
export type ConfigSource = Readonly<Record<string, string | undefined>>;

export class ConfigError extends Error {
  readonly problems: readonly string[];

  constructor(problems: readonly string[]) {
    super(`Invalid configuration:\n  ${problems.join("\n  ")}`);
    this.name = "ConfigError";
    this.problems = problems;
  }
}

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

/** Throws `ConfigError` that names every bad variable. Values are never printed. */
export function readConfig(source: ConfigSource): Config {
  const result = Schema.safeParse(withoutEmpty(source));
  if (result.success) return result.data;
  throw new ConfigError(
    result.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`),
  );
}
