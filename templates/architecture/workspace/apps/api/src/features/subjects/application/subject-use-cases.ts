/**
 * Template: the use cases of a slice: load, decide through the domain, save.
 * They take ports and values and return a value; a refusal the specification
 * names is part of the return type. No HTTP, no SQL, no environment.
 *
 * How to adapt: one function per thing a user can do.
 * Reading: references/architecture/slices.md
 */
import type { AddResult, SubjectStore } from "../domain/subject-store.ts";
import { archive, type Subject, type SubjectId } from "../domain/subject.ts";

// SUBJECT ----------------------------------------------------------------------

export interface SubjectDeps {
  readonly store: SubjectStore;
  readonly now: () => Date;
}

export type ArchiveSubjectResult =
  | { readonly ok: true; readonly subject: Subject }
  | { readonly ok: false; readonly refusal: "not-found" | "already-archived" | "stale" };

export interface SubjectUseCases {
  readonly list: () => Promise<readonly Subject[]>;
  readonly create: (name: string) => Promise<AddResult>;
  readonly archive: (id: SubjectId) => Promise<ArchiveSubjectResult>;
}

export function createSubjectUseCases({ store, now }: SubjectDeps): SubjectUseCases {
  return {
    list: () => store.list(),
    create: (name) => store.add(name),
    archive: async (id) => {
      const subject = await store.get(id);
      if (subject === undefined) return { ok: false, refusal: "not-found" };
      const decided = archive(subject, now());
      return decided.ok ? store.save(decided.subject) : decided;
    },
  };
}
