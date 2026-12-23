import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";

import { users } from "./db/schema.ts";

const db = drizzle(process.env["DATABASE_URL"] ?? "");

export async function createUser(email: string, name: string) {
  const [user] = await db.insert(users).values({ email, name }).returning();
  return user;
}

export async function greeting(id: string): Promise<string> {
  const [user] = await db.select({ name: users.name }).from(users).where(eq(users.id, id));
  return user === undefined ? "Hello" : `Hello ${user.name}`;
}
