/**
 * Template: start and stop of an observed server.
 *
 * Start: settings, telemetry, logger, crash handlers, app, server. Telemetry
 * comes first because a metric that is created before it stays silent.
 * Stop: `/ready` fails, open requests end, work that goes on after an answer
 * ends (both within one deadline), the database is closed, then
 * telemetry and the reports of errors are sent. The exit code of a clean stop is 0.
 *
 * SUBJECT: the name of the service, the database, the addresses.
 * Reading: references/observability/health.md
 */
import { Database } from "bun:sqlite";

import { getConnInfo } from "@hono/bun";
import * as z from "zod";

import { consoleReporter } from "./error-reporter.ts";
import { createLogger } from "./logger.ts";
import { intText, observabilityShape, withoutEmpty } from "./observability-config.ts";
import { createObservedApp, type Note } from "./observed-app.ts";
import { exitOnUnhandledErrors } from "./process-errors.ts";
import { startTelemetry } from "./telemetry.ts";
import { correlation } from "./tracing.ts";

/** Below the 10 s after which `docker stop` kills the process: the last spans need time too. */
const GRACE_MS = 8_000;
/** Above the longest answer: Bun cuts a connection that is silent for longer (10 s by default). */
const IDLE_SECONDS = 15;

// SUBJECT: the other settings of the project join the same schema.
const Settings = z.object({
  ...observabilityShape,
  PORT: intText.pipe(z.int().min(0).max(65_535)).default(3000),
  TRANSLATOR_URL: z.url().default("http://127.0.0.1:9/translate"),
});
const config = Settings.parse(withoutEmpty(process.env));
const identity = {
  service: "notes-api", // SUBJECT
  release: config.RELEASE,
  environment: config.DEPLOY_ENVIRONMENT,
};
const telemetry = startTelemetry({
  ...identity,
  endpoint: config.OTEL_EXPORTER_OTLP_ENDPOINT,
  sampleRatio: config.TRACE_SAMPLE_RATIO,
});
const log = createLogger({ ...identity, level: config.LOG_LEVEL, correlation });
const reporter = consoleReporter(log);
exitOnUnhandledErrors(log, {
  ...reporter,
  // The spans of the crash are still in memory.
  flush: async () => {
    await Promise.all([telemetry.shutdown(), reporter.flush()]);
  },
});

// SUBJECT: the database and the other systems ----------------------------------
const db = new Database(":memory:");
db.run("CREATE TABLE notes (id TEXT PRIMARY KEY, text TEXT NOT NULL)");
db.run("INSERT INTO notes VALUES ('1', 'hello')");
const noteById = db.query<Note, [string]>("SELECT id, text FROM notes WHERE id = ?");
// ------------------------------------------------------------------------------

const stopping = new AbortController();
const app = createObservedApp({
  log,
  reporter,
  shutdown: stopping.signal,
  checks: {
    database: async () => {
      db.query("SELECT 1").get();
    },
  },
  clientOf: (c) => getConnInfo(c).remote.address ?? "unknown",
  findNote: async (id) => noteById.get(id) ?? undefined,
  translatorUrl: config.TRANSLATOR_URL,
});
const server = Bun.serve({ port: config.PORT, idleTimeout: IDLE_SECONDS, fetch: app.fetch });
log.info("process.started", { port: server.port, bun: Bun.version });

/** SUBJECT: work that an answer did not wait for, such as `mail.settled()` of the topic auth. */
const settled = async (): Promise<void> => {};

async function stop(signal: string): Promise<void> {
  if (stopping.signal.aborted) return;
  stopping.abort();
  const deadline = Bun.sleep(GRACE_MS);
  await Promise.race([server.stop(), deadline]);
  await server.stop(true);
  await Promise.race([settled(), deadline]);
  db.close(); // SUBJECT: with the topic database, close() of its handle.
  await Promise.all([telemetry.shutdown(), reporter.flush()]);
  log.info("process.stopped", { signal });
  process.exit(0);
}
// `on`, not `once`: without a handler a second signal ends the process and cuts the open requests.
process.on("SIGTERM", () => void stop("SIGTERM"));
process.on("SIGINT", () => void stop("SIGINT"));
