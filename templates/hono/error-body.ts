/**
 * Template: the body of every refusal of the API, and the one mapping from
 * the issues of a schema to its details. Any module that answers an error
 * uses this file: the error handler and `validate()` of errors.ts, the
 * documented validator of openapi.ts, and a server without a framework.
 *
 * The shape is `{ error: { code, message, details? } }`. A detail names one
 * problem of the input: where (a JSON Pointer), what (the code of the
 * issue) and a text. The input itself is never in it.
 *
 * It imports nothing, so a schema library or a framework is no reason for a
 * second shape. Keep the shape stable: it is a public contract.
 *
 * How to adapt: edit the SUBJECT block (the bound).
 *
 * Reading: references/hono/errors.md, references/zod/errors.md
 */

// SUBJECT: a body has a bounded size even for an input with thousands of issues.
export const MAX_DETAILS = 50;

export interface ErrorDetail {
  /** JSON Pointer (RFC 6901) to the value: "" is the root, "/items/0/name" a field. */
  readonly path: string;
  /** The code of the issue, for example "invalid_type", "too_small", "custom". */
  readonly code: string;
  readonly message: string;
}

export interface ErrorBody {
  readonly error: {
    readonly code: string;
    readonly message: string;
    readonly details?: readonly ErrorDetail[];
  };
}

export function errorBody(
  code: string,
  message: string,
  details?: readonly ErrorDetail[],
): ErrorBody {
  return { error: details === undefined ? { code, message } : { code, message, details } };
}

/** What a Zod issue and an issue of the Standard Schema interface have in common. */
export interface SchemaIssue {
  readonly message: string;
  readonly path?: ReadonlyArray<PropertyKey | { readonly key: PropertyKey }> | undefined;
  readonly code?: string | undefined;
  readonly keys?: readonly string[] | undefined;
}

/** Escapes one path segment for a JSON Pointer: "~" becomes "~0", "/" becomes "~1". */
const segment = (key: PropertyKey): string =>
  String(key).replaceAll("~", "~0").replaceAll("/", "~1");

export function toPointer(path: NonNullable<SchemaIssue["path"]>): string {
  return path.map((step) => `/${segment(typeof step === "object" ? step.key : step)}`).join("");
}

/** One detail per issue; an issue about unknown keys becomes one detail per key, at that key. */
export function detailsOf(issues: readonly SchemaIssue[]): readonly ErrorDetail[] {
  const details: ErrorDetail[] = [];
  for (const { path = [], code = "custom", message, keys } of issues) {
    if (code === "unrecognized_keys" && keys !== undefined) {
      for (const key of keys) {
        details.push({ path: toPointer([...path, key]), code, message: "Unknown field" });
      }
    } else {
      details.push({ path: toPointer(path), code, message });
    }
  }
  return details;
}

const PART: Readonly<Record<string, string>> = { json: "body", form: "body", param: "path" };

/** The body of a refused input. `target` is the part of the request, in the words of Hono. */
export function invalidInput(target: string, issues: readonly SchemaIssue[]): ErrorBody["error"] {
  const details = detailsOf(issues);
  const cut = details.length > MAX_DETAILS;
  return {
    code: "invalid_input",
    message: `Invalid request ${PART[target] ?? target}${cut ? `: the first ${MAX_DETAILS} of ${details.length} problems` : ""}`,
    details: details.slice(0, MAX_DETAILS),
  };
}
