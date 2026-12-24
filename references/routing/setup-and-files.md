# Setup, route files and the generated tree

Read this when adding the router to a project, naming a route file, or
when the route tree and the files disagree. Checked against TanStack
Router 1.172.1, `@tanstack/router-plugin` 1.170.3, Vite 8.4.6.

## Contents

- Install
- Why files
- File names
- The generated tree
- Creating the router
- Linter and formatter
- Mistakes agents make

## Install

```sh
bun add @tanstack/react-router @tanstack/react-query zod
bun add -d @tanstack/router-plugin
```

1. Put `tanstackRouter()` before `react()` in `plugins`. It splits a route
   file while it is still JSX. See `templates/routing/vite.config.ts`.
2. Set `autoCodeSplitting: true`. In 1.x it is off when left out.
3. Set `addExtensions: true`, `quoteStyle: "double"` and
   `semicolons: true`, so generated imports and new route files look like
   the rest of the project. The defaults are no extension, single quotes
   and no semicolons.
4. No Zod adapter is needed: a Zod 4 schema goes into `validateSearch`
   directly.

## Why files

One file per page, found by its address. The plugin writes the tree, the
parent of every route and the types of all paths, and splits the code.
With code-based routes all of that is written by hand: `createRoute` with
`getParentRoute`, `addChildren`, one lazy import per page. Use them only
for routes that are known at run time only. Virtual file routes (a config
that maps addresses to files anywhere) exist for a project with a folder
layout it must keep.

## File names

| Name | Meaning |
| --- | --- |
| `__root.tsx` | The root, around every page. Required |
| `index.tsx` | The page at the address of its folder |
| `route.tsx` | The layout of its folder; renders `<Outlet />` |
| `about.tsx` | `/about` |
| `$subjectId.tsx` | A path param |
| `$.tsx` | The rest of the path, read as `params._splat` |
| `{-$lang}` | An optional param |
| `_authenticated/` | Pathless layout: wraps its files, not in the address |
| `(shop)/` | A folder for order only: no layout, not in the address |
| `posts_.$postId.tsx` | `/posts/:postId` without the layout of `posts` |
| `posts.$postId.tsx` | A dot is a folder: the same as `posts/$postId.tsx` |
| `script[.]js.tsx` | Brackets escape: `/script.js` |
| `-table.tsx`, `-parts/` | Ignored: helpers next to a route |

Use folders, not dots, so that a page and its helpers sit together. A
project that already uses dots keeps them.

1. **A helper in `src/routes` starts with `-`.** Without it the generator
   warns that the file exports no `Route` and leaves it out.
2. **An empty new file is filled in** by the running dev server with the
   right `createFileRoute("...")`. Do not type that path; the plugin also
   corrects it when a file moves.
3. **A pathless layout without a child is an error** when its folder also
   has an `index.tsx`: both have the same address, and the generator stops
   with "Conflicting configuration paths".

## The generated tree

`src/routeTree.gen.ts` is source code of the app: `router.tsx` imports it.

1. **Commit it.** The type check and the tests run without Vite, so a clone
   without the file does not compile.
2. **Never edit it**, and do not resolve a merge conflict in it by hand:
   take either side and start the dev server or the build once.
3. **It is not type checked.** It starts with `@ts-nocheck`. When a route
   file is deleted and the tree is not written again, the missing import
   becomes `any` and `bun run typecheck` reports nothing (run). A new file
   that is not in the tree does fail the type check, at `createFileRoute`.
4. **Check it in the gate:**
   `bun <skill>/scripts/routing/route-tree-check.ts`. It needs no Vite and
   writes nothing.
5. The command `tsr generate` of `@tanstack/router-cli` reads
   `tsr.config.json`, not `vite.config.ts`. With the options in the Vite
   config it writes the tree in another style. One place for the options:
   the Vite config, and no CLI.

## Creating the router

`templates/routing/src/router.tsx` exports a function, so every test
builds its own router with its own cache and history.

| Option | Value | Without it |
| --- | --- | --- |
| `context` | `{ queryClient }` | A loader imports a global client, and tests share a cache |
| `basepath` | `import.meta.env.BASE_URL` | Links leave the app when it is served from a folder |
| `defaultPreload` | `"intent"` | Nothing loads before the click |
| `defaultPreloadStaleTime` | `0` | A preload counts as fresh for 30 seconds: the loader is skipped and the query cache is not asked (run: 1 loader call instead of 2) |
| `defaultStructuralSharing` | `true` | Every navigation gives route context a new identity, and all its readers render (run: 1 extra render, 0 with it) |
| `scrollRestoration` | `true` | Back lands at the wrong height |
| `notFoundMode` | `"root"` | See [pending-errors-not-found.md](pending-errors-not-found.md) |
| `search.strict` | `true` | Unknown search params stay in the address and in `search` |

`declare module "@tanstack/react-router" { interface Register { router: ... } }`
stands next to `createRouter`. Without it nothing fails: every `to` is a
plain string and every link compiles.

Router and query client are created once, in `main.tsx`, outside any
component. `RouterProvider` sits inside `QueryClientProvider`.

## Linter and formatter

`templates/routing/oxlintrc.routing.json` has the exceptions, each with
its reason. Add `**/routeTree.gen.ts` to `ignorePatterns` of both tools. The
`**/` makes the pattern hold in a workspace too, where the file is
`apps/web/src/routeTree.gen.ts`. Oxlint does not take `ignorePatterns` from a
file named in `extends`: write the pattern into the configuration of the project.
The suppression scan of the topic `lint-format` skips `*.gen.ts` by itself and
prints how many files it skipped.

1. `typescript/only-throw-error` reports `throw redirect()`. The exception
   allows the two types of the router, not the rule as a whole: `throw "x"`
   in a route file is still an error (run). The types come from the package
   `@tanstack/router-core`; naming `@tanstack/react-router` does not match (run).
2. `react/only-export-components` reports every route file, also with
   `Route` in `allowExportNames`. It is off for `src/routes/**` only; the
   plugin adds hot updates to these files itself.

## Mistakes agents make

1. Writing or repairing `routeTree.gen.ts` by hand.
2. Placing the router plugin after `react()`.
3. Adding the tree to `.gitignore` because it is generated.
4. Placing shared components in `src/routes` without the dash.
5. Creating the router inside a component: every render starts again.
6. Copying `TanStackRouterVite`, `rootRouteWithContext` or `new Router()`
   from old examples. The names are `tanstackRouter`,
   `createRootRouteWithContext` and `createRouter`.
