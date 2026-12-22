/**
 * Template: the HTTP adapter of a slice. It turns a request into a call of a
 * use case, and the outcome into the contract. It decides nothing itself.
 *
 * - `toWire` is the only place that knows both the domain and the contract.
 *   Its return type is the contract, so a field that is missing there does
 *   not compile.
 * - Every refusal maps to one status and one code. The table is checked by
 *   the compiler: a new refusal without a row is an error.
 *
 * How to adapt: replace SUBJECT, and put the session check of the topic auth
 * in front of the routes that need a user.
 * Reading: references/architecture/slices.md, references/hono/app-structure.md
 */
import { NewSubject, type ErrorCode, type Subject as SubjectWire } from "@app/contract";
import { Hono } from "hono";
import * as z from "zod";

import { ApiError, validate } from "../../../platform/errors.ts";
import type { ArchiveSubjectResult, SubjectUseCases } from "../application/subject-use-cases.ts";
import type { AddResult } from "../domain/subject-store.ts";
import { isSubjectId, type Subject } from "../domain/subject.ts";

// SUBJECT ----------------------------------------------------------------------

type Refusal = Extract<AddResult | ArchiveSubjectResult, { ok: false }>["refusal"];

const REFUSALS = {
  "already-archived": {
    status: 409,
    code: "subject_already_archived",
    message: "The subject is already archived",
  },
  "name-taken": {
    status: 409,
    code: "subject_name_taken",
    message: "Another subject has this name",
  },
  "not-found": { status: 404, code: "not_found", message: "Subject not found" },
  stale: {
    status: 409,
    code: "subject_stale",
    message: "Somebody else changed the subject. Load it again",
  },
} as const satisfies Record<Refusal, { status: 404 | 409; code: ErrorCode; message: string }>;

const refused = (refusal: Refusal): ApiError => {
  const { status, code, message } = REFUSALS[refusal];
  return new ApiError(status, code, message);
};

const toWire = ({ id, name, status }: Subject): SubjectWire => ({ id, name, status });

const SubjectParam = z.object({ id: z.string().refine(isSubjectId, "Not an id") });

export function subjectRoutes(useCases: SubjectUseCases) {
  return new Hono()
    .get("/", async (c) => c.json({ subjects: (await useCases.list()).map(toWire) }, 200))
    .post("/", validate("json", NewSubject), async (c) => {
      const result = await useCases.create(c.req.valid("json").name);
      if (!result.ok) throw refused(result.refusal);
      return c.json(toWire(result.subject), 201);
    })
    .post("/:id/archive", validate("param", SubjectParam), async (c) => {
      const result = await useCases.archive(c.req.valid("param").id);
      if (!result.ok) throw refused(result.refusal);
      return c.json(toWire(result.subject), 200);
    });
}
