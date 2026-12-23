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
    expect(hasCode(thrown, "config-unreadable") && thrown.context).toEqual({ path: "app.json" });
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

test("hasCode refuses a system error, which has a code and no context", () => {
  expect(hasCode(Object.assign(new Error("no file"), { code: "ENOENT" }), "ENOENT")).toBe(false);
});

test("messageOf reads whatever was thrown", () => {
  expect(messageOf(new Error("boom"))).toBe("boom");
  expect(messageOf(new TypeError())).toBe("TypeError");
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

test("causeChain lists every part of an error that holds several", () => {
  const inner = new Error("inner", { cause: new Error("root") });
  expect(causeChain(new AggregateError([inner, "text"], "all failed"))).toEqual([
    "all failed",
    "inner",
    "root",
    "text",
  ]);
  const suppressed = Object.assign(new Error(), { error: "release", suppressed: inner });
  expect(causeChain(suppressed)).toEqual(["Error", "release", "inner", "root"]);
});

test("causeChain follows an error of another realm", () => {
  const foreign = { message: "inner", cause: { message: "root" } };
  expect(causeChain(new Error("top", { cause: foreign }))).toEqual(["top", "inner", "root"]);
});
