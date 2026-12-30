export type Role = "admin" | "member";

export interface Project {
  id: string;
  name: string;
  starred: boolean;
  createdAt: string;
}

export interface Task {
  id: string;
  projectId: string;
  title: string;
  done: boolean;
}

export interface Member {
  id: string;
  name: string;
  email: string;
  role: Role;
}

export interface Activity {
  id: string;
  text: string;
  at: string;
}

export interface Billing {
  plan: "free" | "team";
  seats: number;
  projects: number;
  limits: { projects: number; seats: number };
}
