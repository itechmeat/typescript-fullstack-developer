import { queryOptions } from "@tanstack/react-query";
import { z } from "zod";

export const Project = z.object({ id: z.string(), name: z.string(), description: z.string() });
export type Project = z.infer<typeof Project>;

export const projectsQuery = queryOptions({
  queryKey: ["projects"],
  queryFn: async ({ signal }) => {
    const response = await fetch("/api/projects", { signal });
    if (!response.ok) throw new Error(`GET /api/projects answered ${response.status}`);
    return z.array(Project).parse(await response.json());
  },
});
