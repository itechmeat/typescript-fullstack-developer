/**
 * Template: server-sent events and a WebSocket on Bun.
 *
 * - SSE: the loop ends when the client leaves (`stream.aborted`) or the
 *   server stops (`shutdown`): `server.stop()` waits for every open stream,
 *   so a stream that never ends blocks the drain for ever. A
 *   comment line goes out more often than Bun's `idleTimeout` (10 s by
 *   default), which otherwise closes a quiet stream.
 * - An error thrown inside a stream callback never reaches `app.onError`:
 *   the status line is already sent. Catch it inside the callback and send a
 *   last event the client understands. The third argument of `streamSSE` is
 *   no place for it: Hono then sends `error.message` to the browser.
 * - WebSocket: `upgradeWebSocket` from `@hono/bun` needs the `websocket`
 *   handler of the same package in `Bun.serve` (see server.ts). An open
 *   socket blocks the drain like a stream, so `shutdown` closes it. Keep
 *   header-changing middleware such as CORS off the upgrade route.
 *
 * How to adapt: edit the SUBJECT block (the events and the messages).
 *
 * Reading: references/hono/streaming-and-websockets.md
 */
import { upgradeWebSocket } from "@hono/bun";
import { Hono } from "hono";
import { streamSSE } from "hono/streaming";

export interface RealtimeOptions {
  /** Time between two events. */
  readonly tickMs?: number;
  /** Time between two keep-alive comments; below Bun's idleTimeout. */
  readonly heartbeatMs?: number;
  /** Fires when the server begins to stop; streams and sockets end so the drain can finish. */
  readonly shutdown?: AbortSignal;
}

export function realtimeRoutes(options: RealtimeOptions = {}) {
  const tickMs = options.tickMs ?? 1000;
  const heartbeatMs = options.heartbeatMs ?? 5000;
  const shutdown = options.shutdown ?? new AbortController().signal;

  return new Hono()
    .get("/clock", (c) =>
      streamSSE(c, async (stream) => {
        // Caught here: the error handler of streamSSE sends error.message to the browser.
        try {
          // A reconnecting browser sends the id of the last event it saw.
          let id = Number(c.req.header("Last-Event-ID") ?? 0) || 0;
          // Not Date.now(): a clock that is set back would silence the stream.
          let nextTick = 0;
          while (!stream.aborted && !shutdown.aborted) {
            if (performance.now() >= nextTick) {
              // SUBJECT: what one event carries ------------------------------
              await stream.writeSSE({
                id: String(++id),
                event: "tick",
                data: JSON.stringify({ at: new Date().toISOString() }),
              });
              // ---------------------------------------------------------------
              nextTick = performance.now() + tickMs;
            } else {
              await stream.write(": keep-alive\n\n");
            }
            await stream.sleep(Math.min(heartbeatMs, Math.max(0, nextTick - performance.now())));
          }
        } catch (error) {
          console.error("event stream failed", error);
          await stream.writeSSE({
            event: "error",
            data: JSON.stringify({ code: "stream_failed" }),
          });
        }
      }),
    )
    .get(
      "/echo",
      upgradeWebSocket(() => {
        let leave: (() => void) | undefined;
        return {
          onOpen(_event, ws) {
            leave = () => ws.close(1001, "server stops");
            // An aborted signal fires no event: a socket that opens during the stop closes here.
            if (shutdown.aborted) leave();
            else shutdown.addEventListener("abort", leave, { once: true });
          },
          onClose() {
            if (leave !== undefined) shutdown.removeEventListener("abort", leave);
          },
          // SUBJECT: the messages ----------------------------------------------
          onMessage(event, ws) {
            if (typeof event.data !== "string" || event.data.length > 4096) {
              ws.close(1009, "message too big or not text");
              return;
            }
            ws.send(`echo:${event.data}`);
          },
          // -------------------------------------------------------------------
        };
      }),
    );
}
