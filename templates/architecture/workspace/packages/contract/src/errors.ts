/**
 * Template: the errors of the API as part of the contract. A client decides
 * by `code`; the message is for people and may change at any time.
 *
 * How to adapt: add a code to the SUBJECT block in the change that first
 * sends it. Never rename or reuse a code: installed clients know the old one.
 * Reading: references/architecture/contract.md
 */
import * as z from "zod";

export const ERROR_CODES = [
  // Sent by the platform for every route.
  "bad_request",
  "forbidden",
  "internal",
  "invalid_input",
  "method_not_allowed",
  "not_found",
  "payload_too_large",
  "timeout",
  "too_many_requests",
  "unauthorized",
  "unsupported_media_type",
  // SUBJECT: the refusals of the slices.
  "subject_already_archived",
  "subject_name_taken",
  "subject_stale",
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];
/** What a client reads: a newer server may send a code this client does not know. */
export type ReadErrorCode = ErrorCode | "unknown";

/** One problem of the input: a JSON Pointer to the field, the code of the issue, a text. */
const ApiErrorDetail = z.object({ path: z.string(), code: z.string(), message: z.string() });

/**
 * The shape that `platform/error-body.ts` sends. `code` is any text on
 * purpose: a closed list here would refuse the answer of a newer server. For
 * the same reason details of another form are dropped, and the code is kept.
 */
export const ApiErrorBody = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    details: z.array(ApiErrorDetail).optional().catch(undefined),
  }),
});

const known: ReadonlySet<string> = new Set(ERROR_CODES);
export const isErrorCode = (value: string): value is ErrorCode => known.has(value);

/** The code of an error body, or "unknown" for a new code and for a body of another shape. */
export function errorCodeOf(body: unknown): ReadErrorCode {
  const parsed = ApiErrorBody.safeParse(body);
  if (!parsed.success) return "unknown";
  const { code } = parsed.data.error;
  return isErrorCode(code) ? code : "unknown";
}
