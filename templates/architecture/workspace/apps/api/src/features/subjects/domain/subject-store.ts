/**
 * Template: the port of a slice, declared by the domain that needs it. It
 * speaks of subjects, not of rows. An adapter implements it, and
 * `../test/store-law.ts` says what every adapter must do.
 *
 * Reading: references/architecture/slices.md, references/database/repositories.md
 */
import type { ActiveSubject, Subject, SubjectId } from "./subject.ts";

// SUBJECT ----------------------------------------------------------------------

export type AddResult =
  | { readonly ok: true; readonly subject: ActiveSubject }
  | { readonly ok: false; readonly refusal: "name-taken" };

type SaveResult =
  | { readonly ok: true; readonly subject: Subject }
  | { readonly ok: false; readonly refusal: "stale" };

export interface SubjectStore {
  /** The store gives the identity. It refuses a name that is taken, also under two calls at once. */
  readonly add: (name: string) => Promise<AddResult>;
  readonly get: (id: SubjectId) => Promise<Subject | undefined>;
  /** In the order they were added. */
  readonly list: () => Promise<readonly Subject[]>;
  /** Saves a changed subject whole. An older copy is refused. */
  readonly save: (subject: Subject) => Promise<SaveResult>;
}
