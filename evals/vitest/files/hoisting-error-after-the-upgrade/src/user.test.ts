import { beforeEach, describe, expect, test, vi } from "vitest";

import { sendMail } from "./mailer.ts";
import { register } from "./user.ts";

describe("register", () => {
  beforeEach(() => {
    vi.mock("./mailer.ts", () => ({ sendMail: vi.fn() }));
  });

  test("sends a welcome mail", async () => {
    await register("ada@example.com");
    expect(sendMail).toHaveBeenCalledWith("ada@example.com", "Welcome");
  });

  test("registers without the mail", async () => {
    vi.mocked(sendMail).mockRejectedValue(new Error("down"));
    expect(await register("ada@example.com")).toEqual({
      email: "ada@example.com",
      welcomed: false,
    });
  });

  test("says that the mail was sent", async () => {
    expect((await register("ada@example.com")).welcomed).toBe(true);
  });
});
