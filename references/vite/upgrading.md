# Upgrading between majors

Read this when moving a project to a new major of Vite (today: to 8), when
code or a guide written for an older Vite meets the current one, or when
the build prints a deprecation. Checked against Vite 8.4.6 and the
migration guides of Vite 7 and Vite 8.

## Contents

- Policy
- The procedure
- From 7 to 8
- From 6 to 7
- Deprecations to clear now
- Plugins during an upgrade
- Errors and fixes

## Policy

1. **One major at a time.** From 6, apply the 7 guide, build and test,
   then the 8 guide. Each guide assumes the previous one is done.
2. **Pin the minor** (`~8.4.6`) and upgrade minors on purpose: the
   documentation allows type definition changes in a minor.
3. **Supported versions:** the current minor gets fixes; the previous
   major's last minor gets important fixes and security patches; the one
   before that gets security patches only. A project two majors behind
   gets nothing else.
4. **Upgrade plugins with Vite.** A plugin declares the Vite range it
   supports in `peerDependencies`; read it before upgrading
   (`bun pm view <plugin> peerDependencies`).

## The procedure

```
- [ ] 1. Read the migration guide of the target major (vite.dev/guide/migration)
- [ ] 2. On the current version: future: "warn" in the config, run dev and build, fix every warning
- [ ] 3. bun <skill>/scripts/vite/vite-audit.ts: fix every deprecated option it lists
- [ ] 4. Upgrade vite and every plugin together; check peer ranges
- [ ] 5. bunx vite --force once (new pre-bundle), then bun run build
- [ ] 6. Compare the build: chunk list, CSS output, bundle-leak-scan.ts
- [ ] 7. Run the tests, then load the main routes in vite preview
- [ ] 8. Remove future: "warn" and any temporary legacy option, with a dated note
```

Step 6 matters in Vite 8 because the bundler, the transformer and both
minifiers changed: identical source can produce different chunks and
slightly different CSS.

## From 7 to 8

Vite 8 replaced esbuild and Rollup with Rolldown and Oxc.

| Change | What to do |
| --- | --- |
| Default `build.target` raised to Chrome/Edge 111, Firefox 114, Safari 16.4 | Accept, or set the product's browsers explicitly |
| `build.rollupOptions` and `worker.rollupOptions` renamed to `*.rolldownOptions` | Rename (old names are deprecated aliases) |
| `esbuild` option converted to `oxc` | Rename; `esbuild.banner`/`footer` need a small transform plugin; `esbuild.supported` has no equivalent |
| `optimizeDeps.esbuildOptions` converted to `optimizeDeps.rolldownOptions` | Rename |
| JavaScript minified by Oxc, CSS by Lightning CSS | Keep; `build.minify: "esbuild"` is deprecated and needs esbuild installed |
| `manualChunks` object form removed, function form deprecated | `output.codeSplitting.groups` (build.md) |
| CommonJS `default` import made consistent | Fix imports; `legacy.inconsistentCjsInterop` only as a bridge (dependencies.md) |
| `browser`/`module` field format sniffing removed | Packages resolve by `resolve.mainFields` order; alias or patch a broken package |
| `require()` of externals kept as `require()` | `esmExternalRequirePlugin` when ESM output needs imports |
| `import.meta.url` no longer polyfilled in UMD and IIFE output | Define it with an output intro if a library format needs it |
| `build()` throws `BundleError` with an `errors` array | Read `.errors` in scripts |
| Standard decorators are lowered from 8.4.6 on (run); up to 8.4.5 they stay in the output | Upgrade; before that a Babel or SWC plugin for decorator code |
| Plugin `load`/`transform` results get a module type from the extension | Return `moduleType: "js"` (plugins.md) |
| `transformWithEsbuild` needs esbuild installed | Move plugins to `transformWithOxc`, or install esbuild |
| `system` and `amd` output formats gone | Use `es` |
| `import.meta.hot.accept(url)` with a URL removed | Pass a module id |
| Extglobs not supported in globs | Rewrite the pattern |

The `rolldown-vite` package was a preview of Vite 7 on Rolldown. A
project on it moves to `vite@^8` and removes the alias.

## From 6 to 7

| Change | What to do |
| --- | --- |
| Node 18 dropped; Node 20.19+ or 22.12+ required | Upgrade Node in CI and images |
| Default target named `"baseline-widely-available"`; `"modules"` removed | Remove `build.target: "modules"` |
| Sass legacy API removed | Remove `css.preprocessorOptions.scss.api` |
| `splitVendorChunkPlugin` removed | Chunk groups (on 8: `codeSplitting`) |
| `transformIndexHtml` with `enforce`/`transform` keys removed | `order` and `handler` |
| `optimizeDeps.entries` values are always globs | Write globs |
| Some middlewares run before `configureServer` | Check routes that relied on running before CORS handling |

## Deprecations to clear now

These work in 8.4.6 and are planned for removal in the next major. The
`future` option turns each into a warning; `future: "warn"` turns on all
of them:

| `future` key | Replace |
| --- | --- |
| `removePluginHookHandleHotUpdate` | `handleHotUpdate` with `hotUpdate` |
| `removePluginHookSsrArgument` | `options.ssr` in hooks with `this.environment` |
| `removeSsrLoadModule` | `server.ssrLoadModule` with the module runner API |
| `removeServerModuleGraph`, `removeServerReloadModule`, `removeServerPluginContainer`, `removeServerHot`, `removeServerTransformRequest`, `removeServerWarmupRequest` | The same API on `server.environments.<name>` |

Application code rarely meets these; plugins and custom SSR servers do.

## Plugins during an upgrade

1. A plugin that declares an older Vite range is a risk, not a certain
   failure. Build and run the app; if it works, record the mismatch and
   watch the plugin's releases.
2. A plugin that has not been updated for a year and is not needed
   (plugins.md "Before adding a plugin") is removed, not carried along.
3. Plugins built for Rollup may need a filter or `moduleType` change to
   work on Rolldown; the error names the plugin.

## Errors and fixes

| Symptom after the upgrade | Cause | Fix |
| --- | --- | --- |
| `Invalid value for "output.manualChunks": the object form is not supported` | Removed object form | `codeSplitting.groups` |
| `You or a plugin you are using have set optimizeDeps.esbuildOptions` | Deprecated option | `optimizeDeps.rolldownOptions` |
| `Failed to load transformWithEsbuild` | esbuild is no longer installed by Vite | `bun add -d esbuild`, or update the plugin |
| `x is not a function` or `got: object` from a CommonJS import | Interop change | dependencies.md "CommonJS interop" |
| Standard decorators fail to parse in the browser | Vite up to 8.4.5 left them in the output | Vite 8.4.6, or a Babel or SWC plugin with a code filter |
| Different chunk names or sizes | New bundler | Review the chunk list once; adjust `codeSplitting` |
| `[BUNDLER_INITIALIZE_ERROR] 'chrome111' is already specified` | The same browser twice in `build.target` | One version per browser |
