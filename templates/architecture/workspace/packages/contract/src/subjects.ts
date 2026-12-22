/**
 * Template: the contract of one resource.
 *
 * - Paths are written once, here. The server mounts them and the client calls
 *   them, so a renamed path cannot leave one side behind.
 * - A request schema is strict: an unknown field is a mistake of the client.
 *   A response schema strips: a newer server may add a field.
 *
 * How to adapt: rename SUBJECT. Before changing a schema that is in use:
 * references/zod/shared-and-stored.md.
 */
import * as z from "zod";

// SUBJECT ----------------------------------------------------------------------

export const SUBJECTS_PATH = "/api/subjects";
export const subjectArchivePath = (id: string): string =>
  `${SUBJECTS_PATH}/${encodeURIComponent(id)}/archive`;

export const Subject = z.object({
  id: z.uuid(),
  name: z.string(),
  status: z.enum(["active", "archived"]),
});
export type Subject = z.output<typeof Subject>;

export const SubjectList = z.object({ subjects: z.array(Subject) });
export type SubjectList = z.output<typeof SubjectList>;

export const NewSubject = z.strictObject({
  name: z.string().trim().min(1, "Enter a name").max(80, "Use at most 80 characters"),
});
/** What a client sends. */
export type NewSubjectInput = z.input<typeof NewSubject>;
