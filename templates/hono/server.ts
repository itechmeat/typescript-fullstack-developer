/**
 * Template: serve the app with Bun.serve and stop it cleanly.
 *
 * - `fetch: app.fetch` makes Bun pass its server as the second argument, so
 *   `c.env` is the server and `getConnInfo`, `getBunServer` and
 *   `upgradeWebSocket` from `@hono/bun` work. Wrapping `fetch` in a function
 *   that passes anything else breaks them.
 * - `websocket` from `@hono/bun` is required as soon as one route upgrades.
 * - `maxRequestBodySize` is Bun's own limit (128 MiB by default), checked
 *   before Hono runs; keep it above the `bodyLimit` of the app so the app
 *   answers 413 in its own error shape.
 * - `idleTimeout` is Bun's limit of silence on a connection (10 s by
 *   default, 255 at most). A handler that works longer without writing is
 *   cut with a connection reset, so it is set a few seconds above the
 *   request budget: the deadline answers 504 first.
 * - Bun has no graceful shutdown by default. `server.stop()` waits for every
 *   open request, event stream and WebSocket, and ends none of them. So: tell
 *   the streams and sockets to end, drain for a grace period, then cut what
 *   is left with `server.stop(true)`. The grace period stays below the 10 s
 *   after which some process managers kill.
 *
 * How to adapt: nothing to edit; settings come from config.ts.
 *
 * Reading: references/hono/serving-on-bun.md
 */
import { websocket } from "@hono/bun";

import { createApp } from "./app.ts";
import { type Config, ConfigError, readConfig } from "./config.ts";

const BUN_DEFAULT_BODY_LIMIT = 128 * 1024 * 1024;
const BUN_MAX_IDLE_SECONDS = 255;
const GRACE_MS = 8_000;

/** Bun's idle timeout in seconds, a margin above the request budget. */
export const idleSecondsFor = (budgetMs: number): number =>
  Math.min(BUN_MAX_IDLE_SECONDS, Math.ceil(budgetMs / 1000) + 5);

export function startServer(config: Config) {
  const stopping = new AbortController();
  const app = createApp({ config, shutdown: stopping.signal });
  const server = Bun.serve({
    port: config.PORT,
    hostname: config.HOST,
    fetch: app.fetch,
    websocket,
    idleTimeout: idleSecondsFor(config.REQUEST_TIMEOUT_MS),
    maxRequestBodySize: Math.max(BUN_DEFAULT_BODY_LIMIT, config.BODY_LIMIT + 1),
  });

  /** Ends open streams and sockets, drains for at most `graceMs`, then closes the rest. */
  const stop = async (graceMs = GRACE_MS): Promise<void> => {
    stopping.abort();
    await Promise.race([server.stop(), Bun.sleep(graceMs)]);
    await server.stop(true);
  };
  return { server, stop };
}

/** Reads the settings; a bad configuration ends the start with the list of problems and exit code 1. */
function configOrExit(): Config {
  try {
    return readConfig(process.env);
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    console.error(error.message);
    return process.exit(1);
  }
}

if (import.meta.main) {
  const { server, stop } = startServer(configOrExit());
  console.log(`listening on ${server.url.href}`);

  let stopping = false;
  const onSignal = (signal: string) => () => {
    if (stopping) return;
    stopping = true;
    console.log(`${signal}: draining`);
    void stop().then(() => process.exit(0));
  };
  // `on`, not `once`: without a handler a second signal ends the process and cuts the open requests.
  process.on("SIGTERM", onSignal("SIGTERM"));
  process.on("SIGINT", onSignal("SIGINT"));
}
