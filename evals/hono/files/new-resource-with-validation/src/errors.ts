import type { ErrorHandler } from "hono";
import { HTTPException } from "hono/http-exception";

export const onError: ErrorHandler = (error, c) => {
  if (error instanceof HTTPException) {
    return c.json({ error: { code: "refused", message: error.message } }, error.status);
  }
  console.error(error);
  return c.json({ error: { code: "internal", message: "Something went wrong" } }, 500);
};
