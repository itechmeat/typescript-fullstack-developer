/**
 * Template: spans for an incoming request, a database call and an outgoing
 * call, and the duration of requests as a metric.
 *
 * It uses the API package only. Without `startTelemetry()` (telemetry.ts)
 * every call here does nothing, so tests and local runs need no collector.
 *
 * Written by hand on purpose. The packages that patch modules at load time
 * see nothing in a program made by `bun compile`, and those for HTTP export
 * the full address with its query string, which can hold a token.
 *
 * - The name of a span and the attributes of a metric hold the route
 *   pattern, never an address or an id. Each new value of a metric attribute
 *   is a new series that somebody stores and pays for.
 * - A span says that it failed and with which code. The message and the stack
 *   are in the log line with the same `trace_id`.
 * - `trustParent` is off: anybody can send a `traceparent`, and with it force
 *   sampling or join two traces. Turn it on for a service that only your own
 *   services can reach.
 *
 * How to adapt: nothing to edit. Wrap each query in `tracedQuery` in the
 * repository, and call `tracedFetch` where the code called `fetch`.
 * Needs Hono 5. On Hono 4 `createMiddleware` of `hono/factory` stands in for `defineMiddleware`.
 * Reading: references/observability/tracing.md
 */
import {
  type Attributes,
  type Context as TraceContext,
  context,
  isSpanContextValid,
  metrics,
  propagation,
  ROOT_CONTEXT,
  type Span,
  SpanKind,
  SpanStatusCode,
  trace,
} from "@opentelemetry/api";
import {
  ATTR_DB_COLLECTION_NAME,
  ATTR_DB_OPERATION_NAME,
  ATTR_DB_SYSTEM_NAME,
  ATTR_ERROR_TYPE,
  ATTR_HTTP_REQUEST_METHOD,
  ATTR_HTTP_RESPONSE_STATUS_CODE,
  ATTR_HTTP_ROUTE,
  ATTR_SERVER_ADDRESS,
  ATTR_URL_SCHEME,
  METRIC_HTTP_SERVER_REQUEST_DURATION,
} from "@opentelemetry/semantic-conventions";
import { defineMiddleware } from "hono/handler";

import { errorCodeOf } from "./error-reporter.ts";
import type { LogRecord } from "./redact.ts";
import { routeOf } from "./request-event.ts";

const SCOPE = "app";

/** The bounds that the conventions name for this metric, in seconds. */
const DURATION_BUCKETS = [
  0.005, 0.01, 0.025, 0.05, 0.075, 0.1, 0.25, 0.5, 0.75, 1, 2.5, 5, 7.5, 10,
];

/** Any other method is written as `_OTHER`: a client can invent methods without end. */
const METHODS: ReadonlySet<string> = new Set([
  "GET",
  "HEAD",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "OPTIONS",
]);
const methodOf = (method: string): string => (METHODS.has(method) ? method : "_OTHER");

const markFailed = (span: Span, errorType: string): void => {
  span.setAttribute(ATTR_ERROR_TYPE, errorType);
  span.setStatus({ code: SpanStatusCode.ERROR });
};

/** Runs `work` in a span. The span is active, so spans and log lines inside belong to it. */
async function inSpan<T>(
  name: string,
  options: { readonly kind: SpanKind; readonly attributes: Attributes },
  parent: TraceContext,
  work: (span: Span) => Promise<T>,
): Promise<T> {
  return trace.getTracer(SCOPE).startActiveSpan(name, options, parent, async (span) => {
    try {
      return await work(span);
    } catch (error) {
      markFailed(span, errorCodeOf(error));
      throw error;
    } finally {
      span.end();
    }
  });
}

/** Register it after `requestId()` and before `requestEvent()`: the event then carries the trace id. */
export function traceRequests({ trustParent = false }: { readonly trustParent?: boolean } = {}) {
  const duration = metrics.getMeter(SCOPE).createHistogram(METRIC_HTTP_SERVER_REQUEST_DURATION, {
    description: "Duration of HTTP server requests.",
    unit: "s",
    advice: { explicitBucketBoundaries: DURATION_BUCKETS },
  });
  return defineMiddleware(async (c, next) => {
    const start = performance.now();
    const method = methodOf(c.req.method);
    const attributes: Attributes = {
      [ATTR_HTTP_REQUEST_METHOD]: method,
      // Without a valid Host header the address is only a path, and `new URL()` throws.
      [ATTR_URL_SCHEME]: URL.parse(c.req.url)?.protocol.slice(0, -1) ?? "http",
    };
    const parent = trustParent
      ? propagation.extract(ROOT_CONTEXT, Object.fromEntries(c.req.raw.headers))
      : ROOT_CONTEXT;
    await inSpan(method, { kind: SpanKind.SERVER, attributes }, parent, async (span) => {
      await next();
      const route = routeOf(c);
      const { status } = c.res;
      const answer: Attributes = { [ATTR_HTTP_RESPONSE_STATUS_CODE]: status };
      if (route !== undefined) {
        span.updateName(`${method} ${route}`);
        answer[ATTR_HTTP_ROUTE] = route;
      }
      span.setAttributes(answer);
      if (status >= 500) {
        const errorType = c.error === undefined ? String(status) : errorCodeOf(c.error);
        markFailed(span, errorType);
        answer[ATTR_ERROR_TYPE] = errorType;
      }
      duration.record((performance.now() - start) / 1000, { ...attributes, ...answer });
    });
  });
}

export interface Query {
  /** `sqlite`, `postgresql`: the names of the conventions. */
  readonly system: string;
  /** `SELECT`, `INSERT`: what it does. */
  readonly operation: string;
  /** The main table. */
  readonly table: string;
}

/** A span for one database call. It never holds the text of the query or its parameters. */
export const tracedQuery = <T>(query: Query, work: () => Promise<T>): Promise<T> =>
  inSpan(
    `${query.operation} ${query.table}`,
    {
      kind: SpanKind.CLIENT,
      attributes: {
        [ATTR_DB_SYSTEM_NAME]: query.system,
        [ATTR_DB_OPERATION_NAME]: query.operation,
        [ATTR_DB_COLLECTION_NAME]: query.table,
      },
    },
    context.active(),
    work,
  );

/**
 * `fetch` in a span, with the trace context in the headers of the request.
 * The span ends when the headers of the response have arrived.
 */
export async function tracedFetch(
  address: string | URL,
  init: RequestInit = {},
): Promise<Response> {
  const { hostname } = new URL(address);
  const method = methodOf((init.method ?? "GET").toUpperCase());
  const options = {
    kind: SpanKind.CLIENT,
    attributes: { [ATTR_HTTP_REQUEST_METHOD]: method, [ATTR_SERVER_ADDRESS]: hostname },
  };
  return inSpan(method, options, context.active(), async (span) => {
    const headers = new Headers(init.headers);
    propagation.inject(context.active(), headers, {
      set: (carrier, name, value) => carrier.set(name, value),
    });
    const response = await fetch(address, { ...init, headers });
    span.setAttribute(ATTR_HTTP_RESPONSE_STATUS_CODE, response.status);
    if (response.status >= 400) markFailed(span, String(response.status));
    return response;
  });
}

/** For `createLogger`: the ids of the active trace, in the spelling that OpenTelemetry gives for JSON logs. */
export function correlation(): LogRecord {
  const active = trace.getActiveSpan()?.spanContext();
  if (active === undefined || !isSpanContextValid(active)) return {};
  return {
    trace_id: active.traceId,
    span_id: active.spanId,
    trace_flags: active.traceFlags.toString(16).padStart(2, "0"),
  };
}
