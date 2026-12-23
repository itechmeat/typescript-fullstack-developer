/**
 * Template: the settings of logs, traces and metrics, as fields to spread
 * into the schema of the environment of the project. One process has one
 * schema: `z.object({ ...observabilityShape, PORT: ... })`, and it parses
 * `withoutEmpty(process.env)`.
 *
 * How to adapt: nothing to edit.
 * Reading: references/observability/logging.md, references/observability/tracing.md
 */
import * as z from "zod";

import { LOG_LEVELS } from "./logger.ts";

/** `NAME=` gives an empty string: treat it as unset, so that the default applies. */
export function withoutEmpty(
  source: Readonly<Record<string, string | undefined>>,
): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [name, value] of Object.entries(source)) {
    if (value !== undefined && value.trim() !== "") result[name] = value;
  }
  return result;
}

/** A decimal integer written as text. Not z.coerce: it reads "" as 0 and "0x10" as 16. */
export const intText = z.string().regex(z.regexes.integer).transform(Number).pipe(z.int());

/** A decimal number written as text, for shares. */
const decimalText = z
  .string()
  .regex(/^\d+(\.\d+)?$/)
  .transform(Number);

export const observabilityShape = {
  LOG_LEVEL: z.enum(LOG_LEVELS).default("info"),
  /** The commit or the version that runs. The build or the deployment sets it. Same rule as in client-report.ts. */
  RELEASE: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[\w.+@/:-]+$/)
    .default("dev"),
  /** `production`, `staging`. A label for lines and spans, never a switch in the code. */
  DEPLOY_ENVIRONMENT: z.string().min(1).max(32).default("local"),
  /** The address of the collector. Not set: no traces and no metrics are sent. */
  OTEL_EXPORTER_OTLP_ENDPOINT: z.url({ protocol: /^https?$/ }).optional(),
  TRACE_SAMPLE_RATIO: decimalText.pipe(z.number().min(0).max(1)).default(1),
};
