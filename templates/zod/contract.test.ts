import { describe, expect, test } from "bun:test";

import * as z from "zod";

import {
  CreateUserRequest,
  type CreateUserInput,
  User,
  type UserJson,
  UserId,
} from "./contract.ts";

const json: UserJson = {
  id: "123e4567-e89b-42d3-a456-426614174000",
  email: "ada@example.com",
  name: "Ada",
  createdAt: "2026-01-15T10:30:00.000Z",
};

describe("User", () => {
  test("decodes the wire form into a Date", () => {
    const user = z.decode(User, json);
    expect(user.createdAt).toBeInstanceOf(Date);
  });

  test("encodes back to the same wire form", () => {
    expect(z.encode(User, z.decode(User, json))).toEqual(json);
  });

  test("a field added by a newer server is dropped, not refused", () => {
    expect(User.parse({ ...json, avatar: "a.png" })).not.toHaveProperty("avatar");
  });

  test("a time without seconds is refused", () => {
    expect(User.safeParse({ ...json, createdAt: "2026-01-15T10:30Z" }).success).toBe(false);
  });
});

describe("CreateUserRequest", () => {
  test("fills the default and trims", () => {
    const input: CreateUserInput = { email: "ada@example.com", name: "  Ada " };
    expect(CreateUserRequest.parse(input)).toEqual({
      email: "ada@example.com",
      name: "Ada",
      newsletter: false,
    });
  });

  test("an unknown field is refused", () => {
    const result = CreateUserRequest.safeParse({
      email: "ada@example.com",
      name: "Ada",
      role: "admin",
    });
    expect(result.error?.issues[0]?.code).toBe("unrecognized_keys");
  });
});

describe("UserId", () => {
  test("only a parse produces one", () => {
    const id: string = UserId.parse(json.id);
    expect(id).toBe(json.id);
    // @ts-expect-error a plain string is not a UserId
    const forged: UserId = "42";
    expect(UserId.safeParse(forged).success).toBe(false);
  });
});
