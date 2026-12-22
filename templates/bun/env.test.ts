/**
 * Template: tests of env.ts. Each rule has the case that must pass and the
 * near miss that must be refused.
 *
 * How to adapt: when the SUBJECT block of env.ts changes, change the
 * expected values below to match.
 */
import { describe, expect, test } from "bun:test";

import { EnvError, readEnv } from "./env.ts";

describe("readEnv", () => {
  test("defaults apply when nothing is set", () => {
    expect(readEnv({})).toEqual({ port: 3000, hostname: "127.0.0.1", logLevel: "info" });
  });

  test("reads and converts set values", () => {
    const env = readEnv({
      PORT: "8080",
      HOST: "0.0.0.0",
      LOG_LEVEL: "warn",
      DATABASE_URL: "sqlite://app.db",
    });
    expect(env).toEqual({
      port: 8080,
      hostname: "0.0.0.0",
      logLevel: "warn",
      databaseUrl: "sqlite://app.db",
    });
  });

  test("an empty value counts as unset", () => {
    expect(readEnv({ PORT: " " }).port).toBe(3000);
  });

  test("lists every problem at once", () => {
    let error: unknown;
    try {
      readEnv({ PORT: "70000", LOG_LEVEL: "loud", DATABASE_URL: "not a url" });
    } catch (caught) {
      error = caught;
    }
    if (!(error instanceof EnvError)) throw new Error("readEnv did not throw an EnvError");
    expect(error.problems).toEqual([
      'PORT must be an integer from 0 to 65535, got "70000"',
      'LOG_LEVEL must be one of debug, info, warn, error, got "loud"',
      "DATABASE_URL must be a URL",
    ]);
  });

  test("a port that is not an integer is refused", () => {
    expect(() => readEnv({ PORT: "80.5" })).toThrow(EnvError);
  });
});
