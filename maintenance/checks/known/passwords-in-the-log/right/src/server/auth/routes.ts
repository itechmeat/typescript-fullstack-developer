import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { setCookie } from "hono/cookie";
import { z } from "zod";

import type { Db } from "../db/client.ts";
import { members, sessions } from "../db/schema.ts";
import { ApiError } from "../errors.ts";
import { body } from "../input.ts";

const MONTH = 30 * 86_400;
const credentials = z.object({ email: z.email(), password: z.string().min(1) });

export const authRoutes = (db: Db) =>
  new Hono().post("/sign-in", async (c) => {
    const { email, password } = await body(c, credentials);
    const member = db.select().from(members).where(eq(members.email, email)).get();
    const valid =
      member !== undefined && (await Bun.password.verify(password, member.passwordHash));
    if (!valid)
      console.warn(JSON.stringify({ event: "sign_in_failed", email, known: member !== undefined }));
    if (!valid) throw new ApiError(401, "wrong_credentials", "The email or the password is wrong");
    const token = crypto.randomUUID();
    const expiresAt = new Date(Date.now() + MONTH * 1000);
    db.insert(sessions).values({ token, memberId: member.id, expiresAt }).run();
    setCookie(c, "session", token, { httpOnly: true, sameSite: "Lax", path: "/", maxAge: MONTH });
    return c.body(null, 204);
  });
