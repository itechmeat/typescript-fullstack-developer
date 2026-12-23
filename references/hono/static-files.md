# Static files with Hono on Bun

Read this when a Hono app serves files or a front end. Facts checked on Hono
5.0.5, `@hono/bun` 1.0.3 and Bun 1.5.0.

## Static files

`serveStatic` from `@hono/bun` (it moved out of `hono` in version 5).

```ts
app.use(
  "/assets/*",
  serveStatic({ root: "./public", rewriteRequestPath: (p) => p.replace(/^\/assets/, "") }),
);
```

1. **`root` is resolved against the working directory of the process,**
   not against the source file (checked: the same app served the file
   from one folder and answered 404 from another). Start the server from
   the project folder, or pass an absolute root built from
   `import.meta.dir`.
2. **A missing file calls `next()`** (checked), so the request goes on to
   later routes and to `notFound`. Register a single-page fallback last:
   `app.get("*", serveStatic({ path: "./public/index.html" }))`. End the API
   and the assets before it (`app.all("/api/*", (c) => c.notFound())`), or a
   wrong path there answers 200 with HTML (checked); see
   [../routing/deployment.md](../routing/deployment.md).
3. Encoded traversal (`/assets/%2e%2e/secret.txt`) is refused with 404
   (checked).
4. **Protected files do not belong under the served root.** The
   documentation warns that a case-insensitive file system (macOS,
   Windows) serves `/ADMIN/x` for `/admin/x`, while `app.use("/admin/*",
   auth)` does not match it. Linux was not affected in our check because
   its file system is case-sensitive; the rule holds for every platform
   the code may run on.
5. Options, read in the type definitions of Hono 5.0.5: `root`, `path`,
   `rewriteRequestPath`, `mimes`, `onFound` (set cache headers there),
   `onNotFound`, `precompressed` (per the documentation it serves a
   `.br`, `.zst` or `.gz` file next to the original by `Accept-Encoding`).
6. `secureHeaders()` sets `Cross-Origin-Resource-Policy: same-origin`,
   which stops another origin from embedding the files. To allow it,
   see [security.md](security.md).

A front end built by Vite and served by the same process is the topic
`bun` (HTML imports and `routes` of `Bun.serve`) and the topic `vite`.
