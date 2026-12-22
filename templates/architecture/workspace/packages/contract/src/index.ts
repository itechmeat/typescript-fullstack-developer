/**
 * Template: the door of the contract package, all that the API and its
 * clients agree on: paths, request and response schemas, error codes.
 *
 * It exports source: the runtime of the API and the bundler of the front end
 * read TypeScript, so there is no build step and no stale build.
 *
 * It imports Zod and nothing else (`external` in architecture.json). A rule of
 * the business does not belong here: a client would ship it, and a change of
 * the rule would need a release of every client.
 *
 * How to adapt: one file per resource, each name listed here.
 * Reading: references/architecture/contract.md
 */
export {
  ApiErrorBody,
  ERROR_CODES,
  errorCodeOf,
  isErrorCode,
  type ErrorCode,
  type ReadErrorCode,
} from "./errors.ts";
export {
  NewSubject,
  Subject,
  SubjectList,
  SUBJECTS_PATH,
  subjectArchivePath,
  type NewSubjectInput,
} from "./subjects.ts";
