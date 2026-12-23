import { Hono } from "hono";

export const app = new Hono().get("/hello/:name", (c) => c.text(`hello ${c.req.param("name")}`));
