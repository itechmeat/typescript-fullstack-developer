import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";

const names = new Map([["1", "Ada"]]);

export const users = new Hono()
  .get("/:id", (c) => {
    const name = names.get(c.req.param("id"));
    if (name === undefined) throw new HTTPException(404, { message: "no such user" });
    return c.json({ id: c.req.param("id"), name });
  })
  .get("/:id/secret", (c) => {
    if (c.req.header("authorization") === undefined) {
      throw new HTTPException(401, {
        res: new Response("Unauthorized", {
          status: 401,
          headers: { "WWW-Authenticate": "Bearer" },
        }),
      });
    }
    return c.json({ secret: "42" });
  });
