/**
 * Template: environment variables, read and checked once at startup.
 *
 * Bun loads `.env` files by itself (references/bun/environment.md), so no
 * package is needed to read them. What is needed is one place that turns
 * strings into typed values and fails at startup, listing every problem,
 * instead of deep inside a request.
 *
 * How to adapt: edit the SUBJECT block. Keep `readEnv` pure (it takes the
 * source as an argument) so tests pass their own values.
 *
 * Reading: references/bun/environment.md
 */

export type LogLevel = "debug" | "info" | "warn" | "error";

// SUBJECT: the settings of the application ----------------------------------

export interface Env {
  readonly port: number;
  readonly hostname: string;
  readonly logLevel: LogLevel;
  /** Optional: absent means the feature is off. */
  readonly databaseUrl?: string;
}

function parse(read: Reader): Env {
  const port = read.port("PORT", 3000);
  const hostname = read.text("HOST", "127.0.0.1");
  const logLevel = read.oneOf("LOG_LEVEL", ["debug", "info", "warn", "error"], "info");
  const databaseUrl = read.optionalUrl("DATABASE_URL");
  // With exactOptionalPropertyTypes an absent value is left out, not set to undefined.
  return { port, hostname, logLevel, ...(databaseUrl === undefined ? {} : { databaseUrl }) };
}

// ----------------------------------------------------------------------------

export type EnvSource = Readonly<Record<string, string | undefined>>;

export class EnvError extends Error {
  readonly problems: readonly string[];

  constructor(problems: readonly string[]) {
    super(`invalid environment:\n${problems.map((problem) => `  - ${problem}`).join("\n")}`);
    this.name = "EnvError";
    this.problems = problems;
  }
}

interface Reader {
  text(name: string, fallback?: string): string;
  port(name: string, fallback?: number): number;
  oneOf<T extends string>(name: string, allowed: readonly [T, ...T[]], fallback?: T): T;
  optionalUrl(name: string): string | undefined;
}

/** Reads and checks every setting; throws one EnvError naming all problems. */
export function readEnv(source: EnvSource = process.env): Env {
  const problems: string[] = [];
  const raw = (name: string): string | undefined => {
    const value = source[name]?.trim();
    return value === undefined || value === "" ? undefined : value;
  };

  const reader: Reader = {
    text(name, fallback) {
      const value = raw(name) ?? fallback;
      if (value === undefined) problems.push(`${name} is required`);
      return value ?? "";
    },
    port(name, fallback) {
      const value = raw(name);
      if (value === undefined) {
        if (fallback === undefined) problems.push(`${name} is required`);
        return fallback ?? 0;
      }
      const port = Number(value);
      if (!Number.isInteger(port) || port < 0 || port > 65535) {
        problems.push(`${name} must be an integer from 0 to 65535, got "${value}"`);
      }
      return port;
    },
    oneOf(name, allowed, fallback) {
      const value = raw(name);
      if (value === undefined) {
        if (fallback === undefined) problems.push(`${name} is required`);
        return fallback ?? allowed[0];
      }
      const match = allowed.find((candidate) => candidate === value);
      if (match === undefined)
        problems.push(`${name} must be one of ${allowed.join(", ")}, got "${value}"`);
      return match ?? allowed[0];
    },
    optionalUrl(name) {
      const value = raw(name);
      if (value !== undefined && !URL.canParse(value)) problems.push(`${name} must be a URL`);
      return value;
    },
  };

  const env = parse(reader);
  if (problems.length > 0) throw new EnvError(problems);
  return env;
}
