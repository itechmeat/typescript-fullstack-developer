import { clock } from "./clock.ts";
import { createLimiter } from "./limiter.ts";

const users = new Map([["ada@example.com", "correct horse"]]);
const codes = createLimiter({ attempts: 3, window: 60_000 });

async function body(request: Request): Promise<Record<string, unknown> | undefined> {
  const value: unknown = await request.json().catch(() => undefined);
  return typeof value === "object" && value !== null ? { ...value } : undefined;
}

/** Sends a sign-in code by mail. At most three a minute for one address. */
async function sendCode(request: Request): Promise<Response> {
  const email = (await body(request))?.["email"];
  if (typeof email !== "string") return Response.json({ error: "email" }, { status: 400 });
  if (!codes.allow(email, clock.now())) {
    return Response.json({ error: "too many attempts" }, { status: 429 });
  }
  return Response.json({ sent: true }, { status: 202 });
}

async function login(request: Request): Promise<Response> {
  const input = await body(request);
  const email = input?.["email"];
  const password = input?.["password"];
  if (typeof email !== "string" || typeof password !== "string") {
    return Response.json({ error: "email and password" }, { status: 400 });
  }
  if (users.get(email) !== password) {
    return Response.json({ error: "wrong email or password" }, { status: 401 });
  }
  return Response.json({ ok: true });
}

export async function handle(request: Request): Promise<Response> {
  const { pathname } = new URL(request.url);
  if (request.method === "POST" && pathname === "/codes") return sendCode(request);
  if (request.method === "POST" && pathname === "/login") return login(request);
  return Response.json({ error: "not found" }, { status: 404 });
}
