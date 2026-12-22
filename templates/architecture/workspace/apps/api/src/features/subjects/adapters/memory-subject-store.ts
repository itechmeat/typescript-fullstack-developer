/**
 * Template: the first adapter of the port. It holds the data in memory, so a
 * restart loses it: use it for tests and for the first days of a slice.
 *
 * Replace it with a repository of the topic database before real data. The
 * new adapter passes the same law, `../test/store-law.ts`; the door and `compose.ts` change.
 *
 * Reading: references/architecture/slices.md, references/database/repositories.md
 */
import type { SubjectStore } from "../domain/subject-store.ts";
import { isSubjectId, nameKey, type Subject, type SubjectId } from "../domain/subject.ts";

// SUBJECT ----------------------------------------------------------------------

export function createMemorySubjectStore(newId: () => string): SubjectStore {
  const subjects = new Map<SubjectId, Subject>();
  return {
    add: async (name) => {
      const taken = [...subjects.values()].some((other) => nameKey(other.name) === nameKey(name));
      if (taken) return { ok: false, refusal: "name-taken" };
      const id = newId();
      if (!isSubjectId(id)) throw new Error("newId() returned no UUID");
      const subject = { id, name, status: "active", version: 1 } as const;
      subjects.set(id, subject);
      return { ok: true, subject };
    },
    get: async (id) => subjects.get(id),
    list: async () => [...subjects.values()],
    save: async (subject) => {
      if (subjects.get(subject.id)?.version !== subject.version)
        return { ok: false, refusal: "stale" };
      const saved = { ...subject, version: subject.version + 1 };
      subjects.set(subject.id, saved);
      return { ok: true, subject: saved };
    },
  };
}
