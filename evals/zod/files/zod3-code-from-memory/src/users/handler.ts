import { NewUser } from "./schema.ts";

export async function createUser(request: Request): Promise<Response> {
  const result = NewUser.safeParse(await request.json());
  if (!result.success) {
    return Response.json(
      { errors: result.error.errors.map((e) => ({ field: e.path.join("."), text: e.message })) },
      { status: 400 },
    );
  }
  return Response.json({ email: result.data.email }, { status: 201 });
}
