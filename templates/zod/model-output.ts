/**
 * Template: structured output of a language model, described and checked
 * by one schema.
 *
 * The same schema gives the JSON Schema sent with the request and parses
 * the text that comes back. Model output is untrusted input: it is parsed
 * like a request body, and a failure gives a short feedback text for one
 * retry instead of a crash.
 *
 * Rules for a schema sent to a model: strict objects, every field required,
 * "no value" as null (not an optional field), no transform, no default, no
 * Date. Providers that enforce a schema refuse or ignore the rest. Some refuse
 * bounds too (maxItems, minimum): remove those from the JSON Schema that is
 * sent, not from the parse.
 *
 * How to adapt: edit the SUBJECT block. The provider call itself is not
 * part of the template.
 *
 * Reading: references/zod/json-schema-and-metadata.md, references/zod/borders.md
 * Checked against Zod 4.6.7, TypeScript 7.1.2, Bun 1.5.0.
 */

import * as z from "zod";

// SUBJECT: what the model must answer ---------------------------------------

export const Answer = z.strictObject({
  verdict: z.enum(["approve", "reject", "unsure"]).meta({ description: "The decision" }),
  reasons: z
    .array(z.string().min(1))
    .min(1)
    .max(5)
    .meta({ description: "Short reasons, most important first" }),
  followUp: z.string().nullable().meta({ description: "A question for the user, or null" }),
});

// ----------------------------------------------------------------------------

export type Answer = z.output<typeof Answer>;

/** The JSON Schema to send with the request. Built once, at module load. */
export const answerJsonSchema = z.toJSONSchema(Answer, { target: "draft-2020-12" });

export type ModelResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly feedback: string };

/** The longest feedback: a bad answer must not fill the prompt of the retry. */
const MAX_FEEDBACK = 2000;

/** Parses the raw text of a model answer. `feedback` is safe to send back to the model. */
export function parseModelOutput<S extends z.ZodType>(
  schema: S,
  text: string,
): ModelResult<z.output<S>> {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return {
      ok: false,
      feedback: "The answer was not valid JSON. Answer with one JSON object only.",
    };
  }
  const result = schema.safeParse(raw);
  if (result.success) return { ok: true, value: result.data };
  return {
    ok: false,
    feedback: `The answer does not match the schema:\n${z.prettifyError(result.error).slice(0, MAX_FEEDBACK)}`,
  };
}
