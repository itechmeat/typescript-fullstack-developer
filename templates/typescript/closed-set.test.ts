import { expect, test } from "bun:test";

import { canWrite, greet, isRole, outranks, ROLE_RANK, ROLES } from "./closed-set.ts";
import type { Role } from "./closed-set.ts";

// Compiled, never run.
type Equal<A, B> =
  (<T>(value: T) => T extends A ? 1 : 2) extends <T>(value: T) => T extends B ? 1 : 2
    ? true
    : false;
type Expect<T extends true> = T;
export type RoleIsTheUnionOfTheList = Expect<Equal<Role, "owner" | "editor" | "viewer">>;
export type RankKeepsItsLiterals = Expect<Equal<(typeof ROLE_RANK)["owner"], 3>>;

// @ts-expect-error a table that misses a member does not compile
export const incomplete = { owner: 1, editor: 2 } as const satisfies Record<Role, number>;

test("the list and the table have the same members", () => {
  expect(Object.keys(ROLE_RANK).toSorted()).toEqual(ROLES.toSorted());
  expect(new Set(ROLES).size).toBe(ROLES.length);
});

test("the guard accepts members and nothing else", () => {
  for (const role of ROLES) expect(isRole(role)).toBe(true);
  for (const other of ["Owner", "admin", "", 3, null, undefined, { role: "owner" }])
    expect(isRole(other)).toBe(false);
  // A name from Object.prototype is not a member.
  expect(isRole("constructor")).toBe(false);
});

test("the tables answer for every member", () => {
  expect(ROLES.filter(canWrite)).toEqual(["owner", "editor"]);
  expect(outranks("owner", "viewer")).toBe(true);
  expect(outranks("viewer", "viewer")).toBe(false);
  for (const role of ROLES) expect(greet(role, "Ada")).toContain("Ada");
});
