import { z } from "zod";

export enum Role {
  Admin = "admin",
  Member = "member",
}

const Contact = z.object({
  email: z.string({ required_error: "Email is required" }).email("Not an email"),
});

const Profile = z.object({
  name: z.string().min(1),
  role: z.nativeEnum(Role),
  password: z.string().min(12),
  passwordAgain: z.string(),
});

export const NewUser = Contact.merge(Profile).superRefine((value, ctx) => {
  if (value.password !== value.passwordAgain) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "The passwords differ",
      path: [...ctx.path, "passwordAgain"],
    });
  }
});

export type NewUser = z.infer<typeof NewUser>;
