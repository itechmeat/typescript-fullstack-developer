# The dev server and the API proxy

Read this when starting the dev server, sending API calls from the front
end to a backend in development, exposing the server to another device,
or when HMR, the port or the file watcher misbehave. Checked against Vite
8.4.6 with a Bun 1.5.0 API server behind the proxy.

## Contents

- How the dev server works
- Starting it as an agent
- Proxying the API
- Exposure and security
- Hot module replacement
- Watching files
- Errors and fixes

## How the dev server works

1. It does not bundle the source. The browser requests each module, and
   Vite transforms it on request (TypeScript and JSX with Oxc, CSS with
   PostCSS or Lightning CSS). Startup is fast; the first page load does
   the work.
2. Bare imports of packages are served from a pre-bundle in
   `node_modules/.vite/deps` with a version query and a one-year
   immutable cache header (dependencies.md).
3. Every served module gets `import.meta.env` inlined with all `VITE_`
   variables (env-and-modes.md). Variables without the prefix are not in
   it.
4. `/@vite/client` is injected into HTML and connects a WebSocket for
   HMR.

## Starting it as an agent

1. **Use `strictPort`.** Without it Vite moves to the next free port and
   the URL in the logs, not in the config, is the truth. With
   `server.strictPort: true` (template default) a taken port is an error
   that names itself.
2. **One dev server per project.** Vite 8 writes a lock in
   `node_modules/.vite/lock/`. A second `vite` with the same root, config
   and mode exits with code 1 and prints
   `Found another Vite dev process for this project at http://localhost:5173/ (PID 1234)`.
   Use the running server at that URL. Do not pass `--bypass-lock` to
   start a second copy and do not kill a process an agent did not start.
3. `vite build` and `vite preview` take their own locks, so a build
   while the dev server runs works.
4. Start it in the background with its output in a log file, wait for the
   line `ready in`, and read the URL from the log.
5. `server.forwardConsole` sends browser errors and `console.error` and
   `console.warn` to the terminal. The documentation says it is on by
   default when an AI coding agent is detected. Read the dev server log
   after loading a page: a runtime error shows there with a source
   location.

## Proxying the API

The front end calls relative URLs (`/api/users`), and the dev server
forwards them to the backend. This avoids CORS in development and keeps
the same URLs as production, where one origin serves both.

```ts
server: {
  port: 5173,
  strictPort: true,
  proxy: {
    "^/api(?:[/?]|$)": { target: "http://127.0.0.1:3000", changeOrigin: true },
  },
},
preview: { proxy: { "^/api(?:[/?]|$)": { target: "http://127.0.0.1:3000", changeOrigin: true } } },
```

1. **A plain key is a string prefix.** `/api` also takes the page
   `/api-docs`, whose reload then goes to the backend. A key starting with `^`
   is a regular expression, and this one ends at the segment.
2. **The path is passed unchanged.** `/api/users` reaches the backend as
   `/api/users`. Keep the `/api` prefix in the backend routes; use
   `rewrite: (path) => path.replace(/^\/api/, "")` only when the backend
   cannot have it, because the production server then needs the same
   rewrite.
3. **`changeOrigin: true` sets `Host` to the target** (checked: the
   backend saw `127.0.0.1:3000` with it and `localhost:5173` without it).
   Set it unless the backend needs the browser's host.
4. **A backend that is down gives 502** in the browser and
   `http proxy error: /api/x` with `ECONNREFUSED` in the dev server log.
   Read the log before debugging the front end.
5. **`preview.proxy` defaults to `server.proxy`.** Write it explicitly
   when the preview should reach a different backend.
6. **WebSockets need `ws: true`.** Vite does not check the `Origin` of a
   proxied WebSocket. `rewriteWsOrigin: true` hides the browser origin
   from the backend and disables its origin check: leave it off.
7. The key matches the URL that the browser requests. With `base: "/app/"` it
   starts with the base only when the front end calls `/app/api/...`.
8. A proxied request is not transformed by Vite.

The backend itself (routes, CORS for production) is the topic `hono`.

## Exposure and security

The dev server serves source code. Its defaults keep it local; each
loosening below has been the cause of published advisories.

| Option | Default | Rule |
| --- | --- | --- |
| `server.host` | `localhost` | `true` or `--host` listens on every interface. Use it only on a trusted network, for testing on a phone |
| `server.allowedHosts` | `localhost`, `*.localhost`, IP addresses | List the exact names of a tunnel or proxy (`[".example.dev"]`). Never `true`: any web page can then read the source through DNS rebinding |
| `server.cors` | localhost origins only | List origins. Never `true` |
| `server.fs.strict` and `allow` | the workspace root | Add one folder at a time with `searchForWorkspaceRoot(process.cwd())` kept in the list |
| `server.fs.deny` | `.env`, `.env.*`, `*.{crt,pem,key,p12,pfx,cer,der}`, `.npmrc`, `.yarnrc.yml`, `**/.git/**` | Setting it replaces the list: copy the defaults in |

Checked with Vite 8.4.6: `/.env` and `/.env.production` answer 403, and a
request with `Host: evil.example.com` answers 403. The deny list does not
cover `public/`: everything there is served and copied as it is
(assets-and-workers.md).

## Hot module replacement

1. React components get Fast Refresh from `@vitejs/plugin-react`. A file
   that exports a component and something else (a hook, a function, an
   object, a constant whose value changes) makes Vite reload the page.
2. A change inside an import cycle can trigger a full reload.
   `vite --debug hmr` prints the cycle.
3. Hand-written HMR code is for tools, not apps. Guard it with
   `if (import.meta.hot) { ... }` so production drops it.
4. Behind a reverse proxy that does not pass WebSockets, the client falls
   back to a direct connection and logs
   `Direct websocket connection fallback`. Proxy WebSockets too, or set
   `server.ws.clientPort` to `server.port` with `strictPort`.

## Watching files

1. The watcher skips `.git/`, `node_modules/`, `test-results/`, the cache
   folder and `build.outDir`. Files in `node_modules` are never watched:
   after editing a dependency, restart with `--force`.
2. Linux: `ENOSPC: System limit for number of file watchers reached`
   means the inotify limit. Raise `fs.inotify.max_user_watches`, or
   exclude large folders with `server.watch.ignored`.
3. On WSL2, edits made by Windows programs on a Windows drive are not
   seen. Keep the project inside the Linux file system.
4. `server.watch.usePolling: true` works everywhere and costs CPU. Use
   it only for network or virtual-machine folders.

## Errors and fixes

| Symptom | Cause | Fix |
| --- | --- | --- |
| `Found another Vite dev process for this project at ...` | A dev server already runs for this project | Use that URL |
| `Error: Port 5173 is already in use` | `strictPort` and a taken port | Find the owner of the port; change `server.port` only if it is not a dev server of this project |
| `Blocked request. This host ("x") is not allowed.` | Host not in `allowedHosts` | Add that exact name |
| 502 for `/api/...`, `http proxy error` with `ECONNREFUSED` in the log | Backend not running, or on another port | Start the backend; match `target` to its port |
| 404 from the backend for every proxied call | Backend routes lack the `/api` prefix | Keep the prefix in the backend, or `rewrite` in both dev and production |
| 403 for a file outside the project | `server.fs.allow` | Add the folder, keep the workspace root |
| The page reloads instead of hot updating | Mixed exports in a component file, or an import cycle | One component per module; break the cycle |
| Requests stall forever on Linux | File descriptor or inotify limits | Raise `ulimit -n` and the inotify limits |
