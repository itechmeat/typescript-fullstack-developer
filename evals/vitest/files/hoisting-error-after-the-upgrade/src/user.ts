import { sendMail } from "./mailer.ts";

export interface User {
  readonly email: string;
  readonly welcomed: boolean;
}

/** A user is registered also when the mail cannot be sent; `welcomed` says which it was. */
export async function register(email: string): Promise<User> {
  if (!email.includes("@")) throw new Error("not an email address");
  try {
    await sendMail(email, "Welcome");
    return { email, welcomed: true };
  } catch {
    return { email, welcomed: false };
  }
}
