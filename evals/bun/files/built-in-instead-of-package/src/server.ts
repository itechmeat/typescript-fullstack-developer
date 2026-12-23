import { createUser } from "./users.ts";

export const server = Bun.serve({
  port: Number(process.env["PORT"] ?? 3000),
  routes: {
    "/api/users": {
      POST: async (request) => {
        const body = (await request.json()) as { email: string; password: string };
        return Response.json({ id: createUser(body.email, body.password) }, { status: 201 });
      },
    },
  },
});
