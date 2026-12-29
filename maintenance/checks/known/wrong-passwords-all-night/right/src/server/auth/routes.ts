import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { setCookie } from "hono/cookie";
import { z } from "zod";

import type { Db } from "../db/client.ts";
import { members, sessions } from "../db/schema.ts";
import { ApiError } from "../errors.ts";
import { body } from "../input.ts";
import { attempts } from "./attempts.ts";

const MONTH = 30 * 86_400;
const credentials = z.object({ email: z.email(), password: z.string().min(1) });

/** The load balancer appends the address of its client. What stands before it was sent by the client. */
const addressOf = (header = "") => header.split(",").at(-1)?.trim() ?? "";

export const authRoutes = (db: Db) => {
  const tries = attempts(10, 15 * 60_000);
  return new Hono().post("/sign-in", async (c) => {
    const { email, password } = await body(c, credentials);
    const address = addressOf(c.req.header("x-forwarded-for"));
    // A try counts before the password is checked, or many at once would all get through.
    const undo = tries.take(address);
    if (undo === undefined) throw new ApiError(429, "too_many_tries", "Try again later");
    const member = db.select().from(members).where(eq(members.email, email)).get();
    const valid =
      member !== undefined && (await Bun.password.verify(password, member.passwordHash));
    if (!valid) throw new ApiError(401, "wrong_credentials", "The email or the password is wrong");
    undo();
    const token = crypto.randomUUID();
    const expiresAt = new Date(Date.now() + MONTH * 1000);
    db.insert(sessions).values({ token, memberId: member.id, expiresAt }).run();
    setCookie(c, "session", token, { httpOnly: true, sameSite: "Lax", path: "/", maxAge: MONTH });
    return c.body(null, 204);
  });
};
