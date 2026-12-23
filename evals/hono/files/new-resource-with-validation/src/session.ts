import { getCookie } from "hono/cookie";
import { createMiddleware } from "hono/factory";
import { HTTPException } from "hono/http-exception";

const sessions = new Map([["s-ada", { userId: "u-ada" }]]);

/** Refuses a request without a session and gives the others their user. */
export const signedIn = createMiddleware<{ Variables: { userId: string } }>(async (c, next) => {
  const session = sessions.get(getCookie(c, "session") ?? "");
  if (session === undefined) throw new HTTPException(401, { message: "Sign in first" });
  c.set("userId", session.userId);
  await next();
});
