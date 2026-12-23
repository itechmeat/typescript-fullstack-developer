# Server components: what a Vite app needs to know

Read this when a task, an example or a library mentions Server
Components, `"use client"`, `"use server"`, Server Functions or React
APIs that only work on a server, and the project is a client-rendered
Vite app. Checked against React 19.3.1, Vite 8.4.5 and the react.dev
reference of 2026-12-21.

## Contents

- The short answer
- What each feature needs
- Directives in a Vite app
- APIs to leave alone
- Reading code written for a framework
- When the question is real

## The short answer

The default app of this skill renders in the browser with `createRoot`
and talks to a separate API (the topic `hono`). In that setup Server
Components, Server Functions and their directives do nothing and are not
used. Most React documentation examples that use them have a client
equivalent; use that.

## What each feature needs

| Feature | What it needs | In a client Vite app |
| --- | --- | --- |
| Server Components (async components that run on the server) | A bundler and server that implement React Server Components | Not available; an `async` component is only supported as a Server Component |
| Server Functions (`"use server"`) | The same, plus a server endpoint the bundler generates | Not available; call the API with a mutation |
| `"use client"` | Marks the boundary from server to client modules in such a bundler | Meaningless; Vite drops it |
| `useActionState` `permalink`, progressive enhancement of forms | Server rendering of the form | Not needed; the form works once the script runs |
| `cache`, `cacheSignal` | Server Components | Not for client code; use the query cache |
| `use(browser())` (19.3) | Server rendering, to skip a component there | Not needed: nothing renders on a server |

Vite has a plugin for Server Components (`@vitejs/plugin-rsc`, version
0.5.41 on 2026-12-21, before 1.0). Moving to it, or to a framework, is an
architecture decision for the owner, not a step of a feature task.

## Directives in a Vite app

1. Do not write `"use client"` at the top of files. Vite 8.4.5 drops
   it in the build, without a warning when `@vitejs/plugin-react` is in the
   config (checked). It documents nothing and invites the reader to look
   for a server that does not exist.
2. Do not write `"use server"`. It has no effect without a Server
   Components bundler, and a function the reader believes runs on the
   server runs in the browser, with whatever secrets it holds shipped to
   it.
3. A library may ship files with `"use client"`; that is its business and
   harmless.
4. `scripts/react/react-scan.ts` reports both directives in a project
   without a Server Components setup.

## APIs to leave alone

1. `react-dom/server` and `react-dom/static` (`renderToReadableStream`,
   `prerender`) are for server rendering and static generation. Server
   rendering with Vite is the topic `vite`.
2. `hydrateRoot` is only for HTML rendered by React on a server. A client
   app uses `createRoot`.
3. `cache` from `react` is for Server Components only.
4. `preload`, `preinit`, `preconnect` from `react-dom` work in a client
   app too, but a Vite build already preloads its chunks; use them only
   for third-party origins the app will certainly call.

## Reading code written for a framework

Examples from framework documentation often mix server and client code.
When adapting one:

1. An `async function Page()` that awaits data becomes a component that
   reads a query with `useSuspenseQuery` inside a Suspense boundary.
2. A Server Function called by a form action becomes a mutation called
   from the action (see [events-and-forms.md](events-and-forms.md)).
3. Data passed from a Server Component as a prop becomes a query in the
   client component that needs it.
4. Remove the directives.

## When the question is real

Server rendering or Server Components are worth raising with the owner,
not adding on the side, when one of these is a stated requirement:

1. The first content must be in the HTML (search engines, link previews,
   a slow first load on weak devices measured on real users).
2. Pages must work before or without the script.
3. Large libraries used only to compute what is shown (Markdown,
   syntax highlighting) dominate the bundle and could run on a server.

Without one of them, the client app with a separate API is the default.
