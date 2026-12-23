interface Subject {
  readonly id: string;
  readonly name: string;
  readonly archivedAt: Date | undefined;
}

export function createSubjects() {
  const subjects = new Map<string, Subject>();
  return {
    add(id: string, name: string) {
      subjects.set(id, { id, name, archivedAt: undefined });
    },
    archive(id: string, now: Date) {
      const subject = subjects.get(id);
      if (subject !== undefined) subjects.set(id, { ...subject, archivedAt: now });
    },
    list: () => [...subjects.values()].filter((subject) => subject.archivedAt === undefined),
  };
}

export type Subjects = ReturnType<typeof createSubjects>;
