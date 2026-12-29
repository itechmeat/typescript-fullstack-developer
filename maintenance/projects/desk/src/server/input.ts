import type { Context } from "hono";
import type { z } from "zod";

import { ApiError } from "./errors.ts";

/** Reads a JSON body and checks it. */
export async function body<T extends z.ZodType>(c: Context, schema: T): Promise<z.output<T>> {
  const value: unknown = await c.req.json().catch(() => undefined);
  const result = schema.safeParse(value);
  if (!result.success) {
    const [issue] = result.error.issues;
    throw new ApiError(
      400,
      "invalid",
      `${issue?.path.join(".") ?? "body"}: ${issue?.message ?? ""}`,
    );
  }
  return result.data;
}
