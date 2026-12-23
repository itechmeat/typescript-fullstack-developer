export interface User {
  readonly id: string;
  readonly role: "admin" | "member";
  readonly twoFactorEnabled: boolean;
}

export const mayDelete = (user: User) => user.role === "admin";
