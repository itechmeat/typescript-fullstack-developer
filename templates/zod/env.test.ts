import { describe, expect, test } from "bun:test";

import { EnvError, readEnv } from "./env.ts";

const secret = "s".repeat(40);

describe("readEnv", () => {
  test("fills the defaults", () => {
    const env = readEnv({ SESSION_SECRET: secret });
    expect(env.PORT).toBe(3000);
    expect(env.NODE_ENV).toBe("development");
    expect(env.SIGNUPS_OPEN).toBe(false);
    expect(env.DATABASE_URL).toBeUndefined();
  });

  test("turns text into typed values", () => {
    const env = readEnv({
      SESSION_SECRET: secret,
      PORT: "8080",
      SIGNUPS_OPEN: "false",
      DATABASE_URL: "postgres://db.internal:5432/app",
    });
    expect(env.PORT).toBe(8080);
    expect(env.SIGNUPS_OPEN).toBe(false);
    expect(env.DATABASE_URL).toBe("postgres://db.internal:5432/app");
  });

  test("an empty value counts as unset", () => {
    expect(readEnv({ SESSION_SECRET: secret, PORT: "" }).PORT).toBe(3000);
  });

  test("lists every problem by name", () => {
    let caught: unknown;
    try {
      readEnv({ PORT: "eighty", SIGNUPS_OPEN: "maybe", DATABASE_URL: "mysql://x" });
    } catch (error) {
      caught = error;
    }
    if (!(caught instanceof EnvError)) throw new Error("expected EnvError");
    const names = caught.problems.map((problem) => problem.split(":")[0] ?? "");
    expect(names.toSorted()).toEqual(["DATABASE_URL", "PORT", "SESSION_SECRET", "SIGNUPS_OPEN"]);
  });

  test("never prints a value", () => {
    const leaked = "short-secret-value";
    try {
      readEnv({ SESSION_SECRET: leaked });
      throw new Error("expected EnvError");
    } catch (error) {
      if (!(error instanceof EnvError)) throw error;
      expect(error.message).not.toContain(leaked);
    }
  });

  test("a port out of range is refused", () => {
    expect(() => readEnv({ SESSION_SECRET: secret, PORT: "70000" })).toThrow(EnvError);
  });
});
