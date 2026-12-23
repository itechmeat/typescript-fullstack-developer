/**
 * Template: the HTTP border of a server, framework-free.
 *
 * Input: read the body or the query, parse it with the request schema, and
 * either get a typed value or a ready 400 response in the one error shape.
 * Output: encode the value with the response schema before it is sent, so
 * the server never answers with a shape the contract does not allow.
 *
 * The functions take a standard `Request` and return a standard `Response`,
 * so they work in `Bun.serve` and in any framework that exposes them.
 *
 * How to adapt: edit the SUBJECT block. The rest is generic.
 *
 * The error body and the mapping of issues are `error-body.ts` of the topic
 * `hono`, which owns the error shape: copy it next to this file.
 *
 * Reading: references/zod/borders.md, references/zod/errors.md
 * Checked against Zod 4.6.7, TypeScript 7.1.2, Bun 1.5.0.
 */

import * as z from "zod";

import { type ErrorBody, errorBody, invalidInput } from "./error-body.ts";

export type Parsed<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly response: Response };

// SUBJECT: limits of this server --------------------------------------------

/** Query keys that may repeat (`?tag=a&tag=b`). Every other key keeps its first value. */
export const LIST_KEYS: ReadonlySet<string> = new Set(["tag"]);

// ----------------------------------------------------------------------------

/** One status for every refused input: a body that is not JSON and a failed schema alike. */
const refuse = (body: ErrorBody): Response => Response.json(body, { status: 400 });

const refuseInput = (target: "json" | "query", error: z.core.$ZodError): Response =>
  refuse({ error: invalidInput(target, error.issues) });

/** Parses a JSON body. safeParseAsync: a refusal is an expected outcome, not an exception. */
export async function readJson<S extends z.ZodType>(
  request: Request,
  schema: S,
): Promise<Parsed<z.output<S>>> {
  if (request.bodyUsed) throw new Error("The request body was already read.");
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return { ok: false, response: refuse(errorBody("bad_request", "The body is not valid JSON.")) };
  }
  const result = await schema.safeParseAsync(raw);
  return result.success
    ? { ok: true, value: result.data }
    : { ok: false, response: refuseInput("json", result.error) };
}

/**
 * Builds a plain object from the query and parses it. A key listed in
 * `listKeys` always becomes an array, so one `?tag=a` is still a list.
 * `Object.fromEntries(searchParams)` would keep only the last value. The
 * schema must be synchronous: an async check throws here.
 */
export function readQuery<S extends z.ZodType>(
  url: URL,
  schema: S,
  listKeys: ReadonlySet<string> = LIST_KEYS,
): Parsed<z.output<S>> {
  const raw: Record<string, string | string[]> = {};
  for (const key of new Set(url.searchParams.keys())) {
    raw[key] = listKeys.has(key) ? url.searchParams.getAll(key) : (url.searchParams.get(key) ?? "");
  }
  const result = schema.safeParse(raw);
  return result.success
    ? { ok: true, value: result.data }
    : { ok: false, response: refuseInput("query", result.error) };
}

/**
 * Encodes a value with the response schema and sends it. A failure here is
 * a bug of the server, not of the client: it throws, and the error handler
 * of the server answers 500 and logs it. Never send the unchecked value.
 */
export function sendJson<S extends z.ZodType>(
  schema: S,
  value: z.output<S>,
  init: ResponseInit = {},
): Response {
  return Response.json(z.encode(schema, value), init);
}
