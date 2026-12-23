export interface User {
  readonly id: string;
  readonly name: string;
}

let user: User | null = null;

/** The API sets the session cookie; this is what the page knows about it. */
export const session = {
  user: () => user,
  async load(): Promise<User | null> {
    const response = await fetch("/api/me");
    user = response.ok ? ((await response.json()) as User) : null;
    return user;
  },
  async signIn(name: string): Promise<void> {
    await fetch("/api/sign-in", { method: "POST", body: JSON.stringify({ name }) });
    await session.load();
  },
};

export type Session = typeof session;
