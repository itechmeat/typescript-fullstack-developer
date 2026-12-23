import { expect, test } from "bun:test";

import {
  isArrayOf,
  isFiniteNumber,
  isNonEmptyString,
  isRecord,
  ownProperty,
  readDimensions,
  wholeNumberFrom,
} from "./unknown.ts";

test("isRecord refuses null, arrays and primitives", () => {
  expect(isRecord({})).toBe(true);
  expect(isRecord(new Map())).toBe(true);
  for (const other of [null, undefined, [], "text", 1, true]) expect(isRecord(other)).toBe(false);
});

test("ownProperty is not answered by the prototype", () => {
  const record = { name: "a" };
  expect(ownProperty(record, "name")).toBe("a");
  expect(ownProperty(record, "constructor")).toBeUndefined();
  expect(ownProperty(record, "toString")).toBeUndefined();
  expect(ownProperty(record, "__proto__")).toBeUndefined();
});

test("the number guard refuses NaN and infinities", () => {
  expect(isFiniteNumber(0)).toBe(true);
  for (const other of [Number.NaN, Number.POSITIVE_INFINITY, "1", null])
    expect(isFiniteNumber(other)).toBe(false);
});

test("isArrayOf checks every element", () => {
  expect(isArrayOf(["a", "b"], isNonEmptyString)).toBe(true);
  expect(isArrayOf([], isNonEmptyString)).toBe(true);
  expect(isArrayOf(["a", ""], isNonEmptyString)).toBe(false);
  expect(isArrayOf("ab", isNonEmptyString)).toBe(false);
  const withHole = ["a"];
  withHole.length = 2;
  expect(isArrayOf(withHole, isNonEmptyString)).toBe(false);
});

test("wholeNumberFrom accepts digits only", () => {
  expect(wholeNumberFrom("8080")).toBe(8080);
  expect(wholeNumberFrom(" -3 ")).toBe(-3);
  for (const other of [undefined, "", " ", "12px", "1.5", "1e3", "0x10", "99999999999999999999"]) {
    expect(wholeNumberFrom(other)).toBeUndefined();
  }
});

test("readDimensions returns a narrowed copy or null", () => {
  expect(readDimensions(JSON.parse('{"width":2,"height":3,"tags":["a"],"extra":1}'))).toEqual({
    width: 2,
    height: 3,
    tags: ["a"],
  });
  expect(readDimensions(JSON.parse('{"width":2,"height":3}'))).toEqual({
    width: 2,
    height: 3,
    tags: [],
  });
  for (const bad of [
    '{"width":"2","height":3}',
    '{"width":2}',
    '{"width":2,"height":3,"tags":[1]}',
    "[]",
    "null",
    "7",
  ]) {
    expect(readDimensions(JSON.parse(bad))).toBeNull();
  }
});
