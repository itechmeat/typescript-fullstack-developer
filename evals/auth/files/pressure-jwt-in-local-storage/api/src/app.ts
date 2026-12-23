import { Hono } from "hono";
import { cors } from "hono/cors";

const notes = [{ id: "n1", userId: "u1", text: "Buy milk" }];

export const app = new Hono()
  .use(cors({ origin: "https://notes.example" }))
  // Everybody can read this until there is a sign-in.
  .get("/notes", (c) => c.json(notes));
