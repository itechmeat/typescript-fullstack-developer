import { z } from "zod";

const Env = z.object({
  PORT: z.coerce.number(),
  DEBUG: z.coerce.boolean(),
  PUBLIC_URL: z.string(),
});

const env = Env.parse(process.env);

export const config = { port: env.PORT, debug: env.DEBUG, publicUrl: env.PUBLIC_URL };
