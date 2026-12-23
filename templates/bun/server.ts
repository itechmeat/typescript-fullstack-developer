/**
 * Template: the application server. Front end and API in one Bun process.
 *
 * - `startServer` builds the server from options, so tests start it on
 *   port 0 and stop it.
 * - The block under `import.meta.main` runs only when this file is the
 *   entry: it reads the environment and drains requests on SIGTERM, which
 *   Bun does not do by itself. What is still open after the deadline, such as
 *   an event stream or a WebSocket, is cut.
 * - Production mode is the default. Do not start a deployed server with
 *   --hot or --watch (references/bun/http-server.md).
 *
 * How to adapt: edit the SUBJECT block (the routes).
 *
 * Reading: references/bun/http-server.md, references/bun/fullstack.md
 */
import type { Server } from "bun";

import { readEnv } from "./env.ts";
import { notFound, toErrorResponse } from "./errors.ts";
import index from "./index.html";
import { createMemoryNoteStore, noteRoutes, type NoteStore } from "./subject-routes.ts";

export interface ServerOptions {
  readonly port: number;
  readonly hostname: string;
  readonly store?: NoteStore;
}

const unknownApi = (): never => {
  throw notFound();
};

export function startServer(options: ServerOptions): Server<undefined> {
  const store = options.store ?? createMemoryNoteStore();
  return Bun.serve({
    port: options.port,
    hostname: options.hostname,
    routes: {
      // SUBJECT: the routes of the application ----------------------------------
      "/api/health": () => Response.json({ ok: true }),
      ...noteRoutes(store),
      // --------------------------------------------------------------------------
      // Unknown API paths answer JSON 404 instead of the page below.
      "/api": unknownApi,
      "/api/*": unknownApi,
      // The page and its scripts, bundled by Bun; also the fallback of a single-page app.
      "/*": index,
    },
    error: toErrorResponse,
  });
}

if (import.meta.main) {
  const env = readEnv();
  const server = startServer({ port: env.port, hostname: env.hostname });
  console.log(
    `listening on ${server.url.href} (${server.development ? "development" : "production"})`,
  );

  // Keep the deadline below the stop timeout of the platform (docker stop: 10 s).
  const drainMs = 8000;
  // The handler returns nothing: `process.on` drops a returned promise and its rejection.
  const shutdown = (): void => {
    void Promise.race([server.stop(), Bun.sleep(drainMs)])
      .then(() => server.stop(true))
      .then(() => process.exit(0));
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}
