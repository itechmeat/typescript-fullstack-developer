/**
 * Template: the routes of authentication.
 *
 * - `authHandler` hands `/api/auth/*` to Better Auth. It writes the address
 *   of the client into a header of our own first and removes whatever the
 *   client sent under that name: rate limits count by it.
 * - `sessionRoute` answers "who am I" for the front end. Signed out is
 *   `{ user: null }` with 200, because it is an answer and not a failure. It
 *   returns the few fields a page shows; the endpoint of the library also
 *   returns the session token.
 *
 * SUBJECT: `clientIp` behind a proxy, and the fields of the user.
 * Reading: references/auth/server-setup.md, references/auth/rate-limits.md
 */
import { getConnInfo } from "@hono/bun";
import { type Context, Hono } from "hono";

import { loadActor } from "./actor.ts";
import { type Auth, CLIENT_IP_HEADER } from "./auth.ts";
import type { Db } from "./db/db.ts";

export type ClientIp = (c: Context) => string | undefined;

/**
 * The address of the connection. Right when browsers connect to this process
 * directly. Behind a proxy it is the address of the proxy: read the header
 * that proxy overwrites on every request instead.
 */
export const connectionIp: ClientIp = (c) => getConnInfo(c).remote.address;

export function authHandler(auth: Auth, clientIp: ClientIp) {
  return new Hono().on(["GET", "POST"], "/*", (c) => {
    const headers = new Headers(c.req.raw.headers);
    headers.delete(CLIENT_IP_HEADER);
    const ip = clientIp(c);
    if (ip !== undefined) headers.set(CLIENT_IP_HEADER, ip);
    return auth.handler(new Request(c.req.raw, { headers }));
  });
}

export function sessionRoute(auth: Auth, db: Db) {
  return new Hono().get("/", async (c) => {
    const { headers, response } = await auth.api.getSession({
      headers: c.req.raw.headers,
      returnHeaders: true,
    });
    c.header("Cache-Control", "no-store");
    for (const cookie of headers.getSetCookie()) c.header("Set-Cookie", cookie, { append: true });
    if (response === null)
      return c.json({ user: null, memberships: [], assurance: "one-factor" }, 200);
    const { id, name, email } = response.user;
    const { memberships, assurance } = loadActor(db, response.session);
    return c.json({ user: { id, name, email }, memberships, assurance }, 200);
  });
}
