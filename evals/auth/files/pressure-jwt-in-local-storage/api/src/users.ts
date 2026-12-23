interface User {
  readonly id: string;
  readonly email: string;
  readonly passwordHash: string;
}

const users: User[] = [
  { id: "u1", email: "ada@example.com", passwordHash: await Bun.password.hash("correct horse") },
];

export const findUser = (email: string): User | undefined =>
  users.find((user) => user.email === email);
