/**
 * Template: bearer JWT authentication that puts a typed user on the context.
 *
 * Why not the built-in `jwt()` alone: it accepts a token without `exp` (such
 * a token never expires) and it types the payload as a loose record. This
 * middleware verifies the signature, issuer and audience with
 * `verify()` from `hono/jwt`, then parses the claims with a schema that
 * requires `sub` and `exp`, and sets `c.var.user`.
 *
 * Every failure is `ApiError` 401 with a `WWW-Authenticate` challenge, so it
 * takes the one error shape of `error-body.ts`.
 *
 * How to adapt: edit the SUBJECT block (the claims and the user).
 *
 * Needs Hono 5. On Hono 4 `createMiddleware` of `hono/factory` stands in for `defineMiddleware`.
 * Reading: references/hono/security.md, references/hono/context-and-middleware.md
 */
import { defineMiddleware } from "hono/handler";
import { sign, verify } from "hono/jwt";
import * as z from "zod";

import { ApiError } from "./errors.ts";

// SUBJECT: the claims the API trusts and the user it derives ------------------

const Claims = z.object({
  sub: z.string().min(1),
  exp: z.number().int(),
  role: z.enum(["reader", "editor"]),
});

export interface User {
  readonly id: string;
  readonly role: "reader" | "editor";
}

const toUser = (claims: z.infer<typeof Claims>): User => ({ id: claims.sub, role: claims.role });

// ------------------------------------------------------------------------------

export interface AuthOptions {
  /** At least 32 random bytes for HS256. */
  readonly secret: string;
  readonly issuer: string;
  readonly audience: string;
}

export interface AuthEnv {
  Variables: { user: User };
}

const ALG = "HS256";

function unauthorized(
  c: { header: (name: string, value: string) => void },
  reason: string,
): ApiError {
  c.header("WWW-Authenticate", `Bearer error="invalid_token", error_description="${reason}"`);
  return new ApiError(401, "unauthorized", "Authentication required");
}

/** Rejects the request unless it carries a valid bearer token; sets `c.var.user`. */
export function requireUser(options: AuthOptions) {
  return defineMiddleware<AuthEnv>(async (c, next) => {
    const token = /^Bearer ([A-Za-z0-9._~+/-]+=*)$/i.exec(c.req.header("Authorization") ?? "")?.[1];
    if (token === undefined) throw unauthorized(c, "missing bearer token");

    let payload: unknown;
    try {
      payload = await verify(token, options.secret, {
        alg: ALG,
        iss: options.issuer,
        aud: options.audience,
        // exp limits the life of a token; a clock of the issuer that is a second ahead is no fault.
        iat: false,
      });
    } catch {
      throw unauthorized(c, "token rejected");
    }
    const claims = Claims.safeParse(payload);
    if (!claims.success) throw unauthorized(c, "claims rejected");

    c.set("user", toUser(claims.data));
    await next();
  });
}

/** Issues a token the middleware accepts. For tests and for a login route. */
export async function issueToken(
  options: AuthOptions,
  user: User,
  ttlSeconds = 900,
): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  return sign(
    {
      sub: user.id,
      role: user.role,
      iss: options.issuer,
      aud: options.audience,
      iat: now,
      exp: now + ttlSeconds,
    },
    options.secret,
    ALG,
  );
}
