# Vite: the order of the work and the vocabulary

The rules are in [overview.md](overview.md). This file is for a whole feature or
review of the topic, and for a word that is not clear. A small change does not need it.

## When this topic applies

1. The project has `vite` in its dependencies, a `vite.config.*`, or an
   `index.html` with `<script type="module" src="/src/...">`.
2. The task creates a front end, changes its build or dev server, reads
   environment variables in browser code, adds assets, CSS, workers or a
   plugin, builds a library of components, or upgrades Vite.

The language is the topic `typescript`, the runtime and package manager
the topic `bun`, tests the topic `vitest`, components the topics `react`
and `shadcn-base-ui`, the API behind the proxy the topic `hono`, and
schemas the topic `zod`. This folder covers Vite's own behaviour.

## The workflow

Copy this list into the working notes for a task in a Vite project.

```
- [ ] 1. bunx vite --version; read the project's vite.config.* and package.json scripts
- [ ] 2. bun <skill>/scripts/vite/vite-audit.ts; read every finding before changing code
- [ ] 3. Start from templates/vite/ where a file is missing (config, tsconfig, env, plugin)
- [ ] 4. Dev server: one instance, strictPort, read its log after loading the page
- [ ] 5. bun run typecheck and bun run test (Vitest, the topic vitest)
- [ ] 6. bun run build; read every warning (INEFFECTIVE_DYNAMIC_IMPORT, chunk size, %VAR%)
- [ ] 7. bun <skill>/scripts/vite/bundle-leak-scan.ts --dist dist
- [ ] 8. vite preview: main routes, a deep link, a clean console
- [ ] 9. Report the Vite version, the commands run and their results
```

## Vocabulary

Use these words with these meanings only.

- **Dev server**: `vite` (also `vite dev`, `vite serve`); serves modules
  one by one with HMR. Its `command` in the config is `"serve"`.
- **Build**: `vite build`; bundles with Rolldown into `dist`.
- **Preview**: `vite preview`; serves `dist` locally. Not a production
  server.
- **Pre-bundle**: the dependencies Vite bundles for the dev server into
  `node_modules/.vite/deps`. Also called dependency optimization
  (`optimizeDeps`).
- **Mode**: the name that selects `.env.[mode]` files; `development` for
  the dev server, `production` for the build, or `--mode <name>`.
  Separate from `NODE_ENV`.
- **Public variable**: an environment variable whose name starts with the
  `envPrefix` (`VITE_`); written into the bundle.
- **Public folder**: `public/`; copied to the output unchanged and served
  at `/`.
- **Asset**: a non-code file imported from source; gets a hashed name.
- **Chunk**: one output JavaScript file. An entry chunk, a lazy chunk from
  `import()`, or a shared or vendor chunk.
- **Manifest**: `.vite/manifest.json`, the map from source entries to
  output files, for servers that render the HTML.
- **Environment**: in Vite 8, one target of the code (`client`, `ssr`)
  with its own module graph and options.
- **Virtual module**: a module a plugin creates, imported by an id such
  as `virtual:build-info`.
