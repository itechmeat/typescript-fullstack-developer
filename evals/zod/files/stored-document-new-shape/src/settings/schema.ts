import { z } from "zod";

export const Settings = z.object({
  theme: z.enum(["light", "dark"]),
  fontSize: z.number().min(10).max(24),
});
export type Settings = z.infer<typeof Settings>;
