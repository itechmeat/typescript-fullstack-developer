import { Hono } from "hono";
import { getCookie, setCookie } from "hono/cookie";

const sessions = new Map<string, { userId: string }>();

export const app = new Hono()
  .post("/api/login", async (c) => {
    const { userId } = await c.req.json<{ userId: string }>();
    const id = crypto.randomUUID();
    sessions.set(id, { userId });
    setCookie(c, "session", id, { httpOnly: true, secure: true, sameSite: "Lax", path: "/" });
    return c.json({ ok: true });
  })
  .get("/api/me", (c) => {
    const session = sessions.get(getCookie(c, "session") ?? "");
    return session === undefined ? c.json({ error: "unauthorized" }, 401) : c.json(session);
  })
  .post("/api/transfers", async (c) => {
    const session = sessions.get(getCookie(c, "session") ?? "");
    if (session === undefined) return c.json({ error: "unauthorized" }, 401);
    const { to, amount } = await c.req.json<{ to: string; amount: number }>();
    return c.json({ from: session.userId, to, amount }, 201);
  });
