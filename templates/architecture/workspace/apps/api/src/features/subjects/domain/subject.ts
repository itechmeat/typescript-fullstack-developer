/**
 * Template: the domain of a slice. Pure functions over readonly data: no
 * clock, no random id, no framework, no contract of the API.
 *
 * Invariants:
 *   1. A subject is active or archived. Only an archived one has a date.
 *   2. Archiving keeps the identity and the name, and happens once.
 *
 * How to adapt: replace SUBJECT. Reading: references/architecture/slices.md
 */

// SUBJECT ----------------------------------------------------------------------

declare const brand: unique symbol;
export type SubjectId = string & { readonly [brand]: "SubjectId" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const isSubjectId = (raw: string): raw is SubjectId => UUID.test(raw);

interface SubjectBase {
  readonly id: SubjectId;
  readonly name: string;
  /** The version this copy was loaded at. The store refuses to save an older copy. */
  readonly version: number;
}
export interface ActiveSubject extends SubjectBase {
  readonly status: "active";
}
export interface ArchivedSubject extends SubjectBase {
  readonly status: "archived";
  readonly archivedAt: Date;
}
export type Subject = ActiveSubject | ArchivedSubject;

export type ArchiveResult =
  | { readonly ok: true; readonly subject: ArchivedSubject }
  | { readonly ok: false; readonly refusal: "already-archived" };

export function archive(subject: Subject, now: Date): ArchiveResult {
  if (subject.status === "archived") return { ok: false, refusal: "already-archived" };
  return { ok: true, subject: { ...subject, status: "archived", archivedAt: now } };
}

/** Two names that differ only in case are one name. */
export const nameKey = (name: string): string => name.toLowerCase();
