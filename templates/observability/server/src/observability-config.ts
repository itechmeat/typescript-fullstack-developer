/**
 * Template: the settings of logs, traces and metrics, as fields to spread
 * into the schema of the environment of the project. One process has one
 * schema: `z.object({ ...observabilityShape, PORT: ... })`.
 *
 * How to adapt: nothing to edit.
 * Reading: references/observability/logging.md, references/observability/tracing.md
 */
import * as z from "zod";

import { LOG_LEVELS } from "./logger.ts";

export const observabilityShape = {
  LOG_LEVEL: z.enum(LOG_LEVELS).default("info"),
  /** The commit or the version that runs. The build or the deployment sets it. */
  RELEASE: z.string().min(1).max(64).default("dev"),
  /** `production`, `staging`. A label for lines and spans, never a switch in the code. */
  DEPLOY_ENVIRONMENT: z.string().min(1).max(32).default("local"),
  /** The address of the collector. Not set: no traces and no metrics are sent. */
  OTEL_EXPORTER_OTLP_ENDPOINT: z.url({ protocol: /^https?$/ }).optional(),
  TRACE_SAMPLE_RATIO: z.coerce.number().min(0).max(1).default(1),
};
