/**
 * Template: OpenTelemetry on Bun. Sends spans and metrics over OTLP/HTTP.
 *
 * It starts the SDK by hand and patches no module, so it works the same with
 * `bun run`, in a bundle, and in a program made by `bun build --compile` or
 * `bun compile` (checked on Bun 1.5).
 *
 * - Call `startTelemetry()` before the app is created. A metric that is
 *   created earlier stays silent for ever; a tracer does not.
 * - Without an endpoint nothing starts, and the functions in tracing.ts do
 *   nothing.
 * - Logs do not go this way. They go to standard output with the trace id.
 * - Await `shutdown()` before the process ends. The last spans and metrics
 *   are still in memory until then.
 *
 * A key for the collector goes into `OTEL_EXPORTER_OTLP_HEADERS`. The
 * exporters read that variable themselves.
 *
 * How to adapt: nothing to edit. Settings come from observability-config.ts.
 * Reading: references/observability/tracing.md, references/observability/metrics.md
 */
import { context, metrics, propagation, trace } from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import { W3CTraceContextPropagator } from "@opentelemetry/core";
import { OTLPMetricExporter } from "@opentelemetry/exporter-metrics-otlp-http";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";
import { defaultResource, resourceFromAttributes } from "@opentelemetry/resources";
import { MeterProvider, PeriodicExportingMetricReader } from "@opentelemetry/sdk-metrics";
import {
  BatchSpanProcessor,
  ParentBasedSampler,
  TraceIdRatioBasedSampler,
  TracerProvider,
} from "@opentelemetry/sdk-trace";
import {
  ATTR_DEPLOYMENT_ENVIRONMENT_NAME,
  ATTR_SERVICE_NAME,
  ATTR_SERVICE_VERSION,
} from "@opentelemetry/semantic-conventions";

export interface TelemetryOptions {
  readonly service: string;
  readonly release: string;
  readonly environment: string;
  /** The address of the collector, without `/v1/traces`. Undefined: telemetry is off. */
  readonly endpoint: string | undefined;
  /** The part of traces to keep, 0 to 1. Metrics count every request at any ratio. */
  readonly sampleRatio: number;
}

export interface Telemetry {
  /** Sends what is in memory, for at most `withinMs`. Never throws. */
  readonly shutdown: (withinMs?: number) => Promise<void>;
}

const SHUTDOWN_MS = 3_000;

export function startTelemetry(options: TelemetryOptions): Telemetry {
  const { service, release, environment, endpoint, sampleRatio } = options;
  if (endpoint === undefined) return { shutdown: async () => {} };

  const url = (signal: string): string => `${endpoint.replace(/\/$/, "")}/v1/${signal}`;
  const resource = defaultResource().merge(
    resourceFromAttributes({
      [ATTR_SERVICE_NAME]: service,
      [ATTR_SERVICE_VERSION]: release,
      [ATTR_DEPLOYMENT_ENVIRONMENT_NAME]: environment,
    }),
  );
  const tracerProvider = new TracerProvider({
    resource,
    // A part of a trace is useless: the first service decides, the others follow.
    sampler: new ParentBasedSampler({ root: new TraceIdRatioBasedSampler(sampleRatio) }),
    spanProcessors: [
      new BatchSpanProcessor({ exporter: new OTLPTraceExporter({ url: url("traces") }) }),
    ],
  });
  const meterProvider = new MeterProvider({
    resource,
    readers: [
      new PeriodicExportingMetricReader({
        exporter: new OTLPMetricExporter({ url: url("metrics") }),
      }),
    ],
  });
  context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
  propagation.setGlobalPropagator(new W3CTraceContextPropagator());
  trace.setGlobalTracerProvider(tracerProvider);
  metrics.setGlobalMeterProvider(meterProvider);

  return {
    shutdown: async (withinMs = SHUTDOWN_MS) => {
      // A collector that is down must not hold the process.
      const sent = Promise.allSettled([tracerProvider.shutdown(), meterProvider.shutdown()]);
      await Promise.race([sent, Bun.sleep(withinMs)]);
    },
  };
}
