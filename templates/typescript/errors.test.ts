import { expect, test } from "bun:test";

import {
  AppError,
  causeChain,
  ConfigMissingError,
  ConfigUnreadableError,
  hasCode,
  messageOf,
  readConfig,
} from "./errors.ts";

test("a missing file gives the code and the path", () => {
  try {
    readConfig("app.json", () => null);
    throw new Error("readConfig did not throw");
  } catch (thrown) {
    expect(thrown).toBeInstanceOf(ConfigMissingError);
    expect(thrown).toBeInstanceOf(AppError);
    expect(hasCode(thrown, "config-missing")).toBe(true);
    if (hasCode(thrown, "config-missing")) {
      expect(thrown.name).toBe("ConfigMissingError");
      expect(thrown.context).toEqual({ path: "app.json" });
      expect(thrown.cause).toBeUndefined();
    }
  }
});

test("a wrapped error keeps its cause", () => {
  try {
    readConfig("app.json", () => "{");
    throw new Error("readConfig did not throw");
  } catch (thrown) {
    expect(thrown).toBeInstanceOf(ConfigUnreadableError);
    expect(hasCode(thrown, "config-missing")).toBe(false);
    if (!(thrown instanceof Error)) throw thrown;
    expect(thrown.cause).toBeInstanceOf(SyntaxError);
    const chain = causeChain(thrown);
    expect(chain).toHaveLength(2);
    expect(chain[0]).toBe("the config file app.json is not valid JSON");
  }
});

test("a valid file is returned as unknown, for a parser to narrow", () => {
  expect(readConfig("app.json", () => '{"port":1}')).toEqual({ port: 1 });
});

test("messageOf reads whatever was thrown", () => {
  expect(messageOf(new Error("boom"))).toBe("boom");
  expect(messageOf("plain")).toBe("plain");
  expect(messageOf({ status: 503 })).toBe('{"status":503}');
  expect(messageOf(undefined)).toBe("undefined");
  const loop: Record<string, unknown> = {};
  loop["self"] = loop;
  expect(messageOf(loop)).toBe("object");
});

test("causeChain stops at a cycle", () => {
  const first = new Error("first");
  const second = new Error("second", { cause: first });
  first.cause = second;
  expect(causeChain(second)).toEqual(["second", "first"]);
});
