/**
 * Template: the production build of templates/bun/server.ts with Bun.build.
 *
 *   NODE_ENV=production bun build.ts
 *   cd dist && NODE_ENV=production bun server.js
 *
 * - `throw: false` makes a failed build return `success: false` with logs
 *   instead of throwing an AggregateError.
 * - `publicPath: "/"` makes asset URLs absolute, so pages at nested paths
 *   load their scripts.
 * - `env: "PUBLIC_*"` inlines only public variables into browser code; the
 *   build reads the .env files of the NODE_ENV this script runs with. A
 *   variable that is not set stays as `process.env.X` and throws in the browser.
 * - The built server finds its pages through paths relative to the working
 *   directory: start it from the output folder.
 *
 * SUBJECT: entry points, output folder, plugins.
 *
 * Reading: references/bun/bundler.md, references/bun/fullstack.md
 */

const OUTDIR = "./dist";

const result = await Bun.build({
  entrypoints: ["./server.ts"],
  outdir: OUTDIR,
  target: "bun",
  minify: true,
  sourcemap: "linked",
  publicPath: "/",
  env: "PUBLIC_*",
  throw: false,
  // plugins: [],
});

if (!result.success) {
  for (const log of result.logs) console.error(log);
  process.exit(1);
}

for (const output of result.outputs) console.log(`${output.kind}\t${output.path}`);
