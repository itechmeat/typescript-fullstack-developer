# WebSockets, `fetch`, DNS and sockets

Read this when adding a WebSocket endpoint, connecting to one, calling
other services with `fetch`, or using raw TCP or UDP. Facts checked on Bun
1.5.0.

## Contents

- WebSocket server
- Typing the socket data
- Sending and backpressure
- Publish and subscribe
- Limits and closing
- WebSocket client
- `fetch`
- DNS
- TCP and UDP
- Errors and fixes

## WebSocket server

```ts
type Session = { userId: string };

const server = Bun.serve({
  routes: {
    "/ws": (req, server) => {
      if (req.headers.get("origin") !== "https://app.example.com") {
        return new Response("Forbidden", { status: 403 });
      }
      if (server.upgrade(req, { data: { userId: "u1" } })) return;
      return new Response("Upgrade required", { status: 426 });
    },
  },
  websocket: {
    data: {} as Session,
    open(ws) { ws.subscribe("news"); },
    message(ws, message) { ws.send(`echo:${String(message)}`); },
    close(ws, code, reason) {},
  },
});
```

1. Upgrade in a route or in `fetch`; return nothing after a successful
   `upgrade()` and a 426 when it fails. `upgrade(req, { headers })` adds
   headers to the 101 response.
2. **Check `Origin` against an allow-list before upgrading.** Browsers send
   cookies with the upgrade and the same-origin policy does not apply, so
   another site can open a socket in the user's name.
3. One set of handlers per server: `open`, `message(ws, string | Buffer)`,
   `close(ws, code, reason)`, `drain`, `ping`, `pong`, and
   `error(error, ws)`. A throw in `message` reaches `error`; a rejected
   async handler does not, it becomes an unhandled rejection. Catch inside
   async handlers.

## Typing the socket data

Give the type with `data: {} as Session` in the `websocket` object. Then
`upgrade(req, { data })` and `ws.data` are typed. Without it
`upgrade(req, { data: {...} })` is a type error (TS2322) and `ws.data` is
possibly undefined. The older `Bun.serve<Session>()` generic still compiles
in 1.5 but the documentation dropped it.

## Sending and backpressure

1. `ws.send(data)` returns the number of bytes sent, `-1` when the message
   was queued under backpressure, and `0` when it was dropped (socket
   closed, or over `backpressureLimit`).
2. **Stop sending on `-1` until `drain` fires, and treat `0` as lost.**
   Ignoring the values loses messages silently under load.
3. `ws.pause()` and `ws.resume()` apply TCP backpressure to a fast client.

## Publish and subscribe

1. `ws.subscribe(topic)`, `ws.unsubscribe(topic)`, `ws.publish(topic,
   message)` (every subscriber **except the sender**),
   `server.publish(topic, message)` (every subscriber),
   `server.subscriberCount(topic)`.
2. `publishToSelf: true` makes `ws.publish` reach the sender too.
3. Closed sockets are unsubscribed automatically.

## Limits and closing

| Setting | Default |
| --- | --- |
| `idleTimeout` | 120 s (0 to 960; 0 turns idle closing and pings off) |
| `sendPings` | `true` |
| `maxPayloadLength` | 16 MB; a larger message closes the socket with 1009 |
| `backpressureLimit` | 16 MB |
| `perMessageDeflate` | Off |

1. `perMessageDeflate: true` negotiates compression. `ws.send` compresses
   only with `true` as the last argument, `server.publish` unless `false`.
   Short messages grow when compressed.
2. `ws.close()` sends 1000; `ws.close(code, reason)` with a reason up to
   123 bytes; `ws.terminate()` drops the connection without a frame. A
   client `close()` without a code arrives as 1005.
3. `server.stop()` leaves sockets open and does not resolve until they
   close: close them, or call `server.stop(true)` after a deadline.

## WebSocket client

1. `new WebSocket(url, { headers, protocols, tls, proxy })` accepts
   headers in Bun, which browsers do not. With `DOM` in the tsconfig `lib`
   this option is a type error ([types-and-modules.md](types-and-modules.md)).
2. Binary messages arrive as `Buffer` (`binaryType` is `"nodebuffer"`).
3. A failed connection fires `error`, then `close` with 1006.

## `fetch`

1. **There is no `timeout` option.** Pass `signal: AbortSignal.timeout(ms)`;
   it rejects with a `TimeoutError`. Every call to another service gets
   one: without it a hung service hangs the request.
2. Connection failures are `TypeError` with `code` set to the errno name
   (`ECONNREFUSED`).
3. Bun extensions: `proxy: "http://..."` (or the `HTTP_PROXY`,
   `HTTPS_PROXY`, `NO_PROXY` variables, read on every call),
   `unix: "/path.sock"`, `tls: { ca, rejectUnauthorized, serverName }`,
   `verbose: true`, `decompress` (default `true`).
4. **Trust a private certificate with `tls: { ca: Bun.file("ca.pem") }`**,
   not with `rejectUnauthorized: false`, which turns verification off.
5. A decompressed response keeps its `Content-Encoding` header. When
   proxying, `new Response(upstream.body, upstream)` drops that header in
   1.5; check it when writing a proxy by hand.
6. Connections are pooled; at most 256 requests run at once by default
   (`BUN_CONFIG_MAX_HTTP_REQUESTS`). An unread response body holds its
   connection: read or cancel every body.
7. `fetch("file:///abs/path")` reads a file; `s3://bucket/key` uses the S3
   credentials ([data-and-storage.md](data-and-storage.md)).
8. GET and HEAD with a body throw a `TypeError`. Credentials in the URL
   become a Basic `Authorization` header.
9. `BUN_CONFIG_VERBOSE_FETCH=curl` logs every `fetch` as a curl command.
10. Do not install `node-fetch`, `undici`, `ws` or `cookie`: the built-ins
    cover them, and Bun replaces some of them at import anyway.

## DNS

1. Bun caches up to 256 lookups for 30 seconds
   (`BUN_CONFIG_DNS_TIME_TO_LIVE_SECONDS`). A service that moves faster
   needs a shorter value.
2. On Linux `fetch` and `node:dns.lookup` both use the system resolver
   (`/etc/nsswitch.conf`). `Bun.dns.lookup` asks the servers of
   `/etc/resolv.conf` itself, so a name that only the system resolver knows
   can fail there; `{ backend: "system" }` changes that.
3. `import { dns } from "bun"`: `dns.prefetch(host)` warms the cache,
   `dns.getCacheStats()` shows hits and misses.

## TCP and UDP

1. `Bun.listen({ hostname, port, socket: { open, data, drain, close } })`
   and `await Bun.connect({ hostname, port, socket: {...} })` for protocols
   that are not HTTP. Handlers are per server; per-socket state lives in
   `socket.data`. `socket.write()` returns the bytes accepted and does not
   buffer the rest: write the remainder in `drain`.
2. `await Bun.udpSocket({ socket: { data(sock, buf, port, addr) {} } })`;
   `send(data, port, address)` needs an IP address, not a host name.
3. For HTTP use `Bun.serve` and `fetch`; for code shared with Node use
   `node:net`.

## Errors and fixes

| Symptom | Cause | Fix |
| --- | --- | --- |
| `upgrade(req, { data })` is a type error | No data type | `websocket: { data: {} as T }` |
| Messages lost under load | `send` results ignored | Stop on `-1`, wait for `drain` |
| Sender does not get its own publish | Default behaviour | `publishToSelf: true` or `server.publish` |
| Client closed with 1009 | Message over `maxPayloadLength` | Raise the limit or split messages |
| Socket dies after 120 s idle | `idleTimeout` | Keep pings on or raise the limit |
| Request to another service hangs | No timeout | `signal: AbortSignal.timeout(ms)` |
| `DEPTH_ZERO_SELF_SIGNED_CERT` | Private certificate | `tls: { ca: Bun.file(...) }` |
| `Invalid address` from UDP `send` | Host name instead of IP | Resolve first |
| Name resolves in `fetch` but not in `Bun.dns.lookup` | It skips the system resolver | `{ backend: "system" }` |
