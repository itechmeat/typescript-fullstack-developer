export interface Project {
  readonly id: string;
  readonly name: string;
  readonly tags: readonly string[];
  readonly ownerId: string;
  readonly createdAt: string;
}

const projects: Project[] = [
  { id: "p1", name: "Website", tags: ["web"], ownerId: "u-ada", createdAt: "2026-01-02T09:00:00Z" },
  {
    id: "p2",
    name: "Mobile app",
    tags: ["app", "beta"],
    ownerId: "u-bob",
    createdAt: "2026-01-02T09:00:00Z",
  },
  {
    id: "p3",
    name: "Data import",
    tags: ["beta"],
    ownerId: "u-ada",
    createdAt: "2026-02-11T14:30:00Z",
  },
];

export const projectStore = {
  all: (): readonly Project[] => projects,
  add(project: Project): void {
    projects.push(project);
  },
};
