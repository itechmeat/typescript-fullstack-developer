/**
 * Template: the entry point. It reads the environment, composes, listens and
 * stops cleanly. No logic: nothing here can be tested without a process.
 *
 * For streams, WebSockets and the reasons of the limits, use the server of
 * the topic hono (`templates/hono/server.ts`). Streams and a `/ready` route
 * must hear that the stop begins: both that server and `main.ts` of the topic
 * observability abort a `stopping` signal first. This app has neither yet.
 * Reading: references/architecture/composition.md, references/hono/serving-on-bun.md
 */
import { compose } from "./compose.ts";
import { readConfig } from "./platform/config.ts";

// Below the 10 s after which `docker stop` kills the process.
const GRACE_MS = 8_000;

const config = readConfig();
const { app, settled, close } = compose(config);
const server = Bun.serve({
  hostname: config.HOST,
  port: config.PORT,
  fetch: app.fetch,
  // Above the budget of a request, so that the budget answers first. 255 is the limit of Bun and of the schema.
  idleTimeout: Math.min(255, Math.ceil(config.REQUEST_TIMEOUT_MS / 1000) + 5),
});
console.log(`listening on ${server.url.href}`);

let stopping = false;
async function stop(): Promise<void> {
  if (stopping) return;
  stopping = true;
  const deadline = Bun.sleep(GRACE_MS);
  await Promise.race([server.stop(), deadline]);
  await server.stop(true);
  await Promise.race([settled(), deadline]);
  await close();
  process.exit(0);
}
// `on`, not `once`: without a handler a second signal ends the process and cuts the open requests.
process.on("SIGTERM", () => void stop());
process.on("SIGINT", () => void stop());
