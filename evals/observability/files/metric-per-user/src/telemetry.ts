import { metrics } from "@opentelemetry/api";

const meter = metrics.getMeter("api");

export const requestDuration = meter.createHistogram("http.server.request.duration", {
  unit: "s",
});
