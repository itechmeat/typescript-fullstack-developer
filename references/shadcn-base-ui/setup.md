# Setup: packages, global CSS, layout, the CLI and registries

Read this when starting a component library on Base UI, adding it to an
existing app, or using the shadcn CLI or a registry. Checked against
`@base-ui/react` 1.10.0, shadcn CLI 4.24.1, Vite 8.4.5 and Vitest 5.1.2.

## Contents

- Packages
- Global CSS and the app root
- Folder layout
- Vite and Vitest: pre-bundle every Base UI entry
- The shadcn CLI as a reader
- Registries
- Errors and fixes

## Packages

```bash
bun add @base-ui/react react react-dom
bun add -d @types/react @types/react-dom
```

1. **One package, `@base-ui/react`.** Every component has its own entry:
   `import { Dialog } from "@base-ui/react/dialog"`. Import from the entry,
   not from the package root, so a file names exactly the components it
   uses and scripts can find them.
2. **The old name `@base-ui-components/react` is dead.** Its last release
   is 1.0.0-rc.0, deprecated with "Package was renamed to @base-ui/react".
   Code or docs that import it are older than 1.0 and have to be checked
   against the current API, not only re-pointed.
3. **Optional peers.** `date-fns` and `@date-fns/tz` are optional peer
   dependencies in 1.10.0; install them only for a component whose page
   asks for them.
4. **No style package exists.** Base UI ships no CSS. Nothing else is
   installed for styling: plain CSS and CSS Modules are built into Vite.
5. **Documentation ships in the package.** `node_modules/@base-ui/react/docs/`
   holds the markdown of every component page, the handbook and the
   release notes of the installed version. Read the page there before
   writing a part: it matches the code that runs, which the website stops
   doing after the next release.

## Global CSS and the app root

The components use the global stylesheets of the topic `css`: copy
`templates/css/global.css`, `reset.css`, `tokens.css`, `fluid.css` and
`layouts.css` to `src/styles/` and import the entry once, first, in
`main.tsx`:

```tsx
import "./styles/global.css";
```

`templates/css/tokens.css` is the one token file (tokens, themes and dark
mode: [tokens-and-themes.md](tokens-and-themes.md)). Besides the tokens,
Base UI needs three things from the page, and the stylesheets of `css`
carry them:

1. **An isolated app root**, in `reset.css`. `isolation: isolate` on the
   element React renders into gives the app its own stacking context.
   Popups are portaled to `<body>`, outside it, so they are always above
   the page whatever `z-index` the page uses. Without it, a sticky header
   with `z-index: 10` covers an open menu.
2. **A positioned body**, in `reset.css`: `body { position: relative; }`.
   iOS Safari 26 and newer draws the page under its toolbars; a backdrop
   needs `position: absolute` to cover that area, and that needs a
   positioned body to work after the page scrolls.
3. **The layer order**, in `global.css` and repeated on the first line of
   every module, so a component rule wins over a reset rule without
   `!important` whatever the import order
   ([architecture.md](../css/architecture.md)).

## Folder layout

One folder per component, the helpers next to them, the global
stylesheets of `css` in their own folder:

```
src/styles/             global.css, reset.css, tokens.css, fluid.css, layouts.css (topic css)
src/components/ui/
  theme.ts              theme switch
  class-name.ts         withClass
  form-errors.ts        Zod errors for <Form errors>
  button/
    Button.tsx          the parts
    button.module.css   their styles
    index.ts            the public exports
    Button.browser.test.tsx
  dialog/ ...
```

Callers import from the folder (`../ui/dialog/index.ts`), never from the
`.tsx` inside it. The anatomy of one folder is in
[component-anatomy.md](component-anatomy.md).

## Vite and Vitest: pre-bundle every Base UI entry

Vite pre-bundles each dependency entry it finds. Every Base UI component
is its own entry, so the first time a file imports a new one
(`@base-ui/react/switch`), Vite optimizes it during the run and reloads.
In a Vitest browser run this was checked to fail the run: "Failed to
fetch dynamically imported module" or "Cannot read properties of null
(reading 'useRef')" from a second copy of React. The next run passes,
which hides the cause. Pre-bundle all entries at start:

```ts
// vite.config.ts, and vitest.config.ts if it is a separate file
export default defineConfig({
  optimizeDeps: { include: ["@base-ui/react/**"] },
});
```

With this line a new component import in a warm cache ran without a
reload (checked with Vite 8.4.5 and Vitest 5.1.2).

## The shadcn CLI as a reader

The CLI is how the shadcn anatomy is read. It is never pointed at the
project: `init` adds a utility-class framework, `cn`, and a theme file in
that framework's syntax, and `add` writes generated components into the
code.

Make one reference project in a scratch folder outside the repository:

```bash
cd <scratch>
bunx shadcn@4.24.1 init -t vite -b base -p nova -n reference --no-monorepo -y
cd reference
bunx shadcn@4.24.1 view dialog select field   # prints the registry items as JSON
```

1. **`-b base` is required.** Without a `components.json`, `view button`
   printed the Radix version (`import { Slot } from "radix-ui"`, `asChild`).
   The reference project's `components.json` has `"style": "base-nova"`, and
   `view` then prints the Base UI version.
2. **`-p <preset>` is required in a script.** Without it `init` stops at
   an interactive preset question.
3. **`view` prints the registry source, not the transformed file.** Its
   imports point into the registry (`@/registry/base-nova/ui/button`, an
   icon placeholder component). Read them as "this part uses the Button";
   do not copy them.
4. **`docs <component> --base base`** prints the links of the component's
   documentation page and example. `info --json` describes a project.
5. **Reference code carries Radix leftovers even on the base style.** The
   base Tooltip of CLI 4.24.1 still selects `data-[state=delayed-open]`,
   which Base UI never sets. Do not trust a hook because the CLI wrote it;
   check it against the Base UI page.
6. **The shadcn `field` item is not built on Base UI's `Field`.** It is
   plain elements with errors passed in by hand. The rewrite builds on
   Base UI `Field` and `Form` instead (forms.md).

Delete the reference project when the work is done; it holds a
utility-class framework and must not be copied from by accident.

## Registries

A registry is a set of JSON items the CLI can `view`, `search` and `add`.
`@shadcn` is the built-in one; others are named `@name` in
`components.json` under `registries`.

1. **Reading other registries works like reading shadcn's:** `view @acme/item`
   in the reference project. Their code is reference code too.
2. **Sharing the project's own components between repositories:** the
   default is a workspace package (topic `bun`). A registry is the
   alternative when the consumers are not in one workspace. A registry
   item can carry the CSS Module: give it `"type": "registry:file"` and a
   target such as `"@ui/button/button.module.css"`; `build` and `add` were
   checked to write it next to the component.
3. **`add` keeps relative imports as written.** A component that imports
   `../class-name.ts` needs that helper shipped as its own item and listed
   in `registryDependencies`; the CLI does not follow the import.
4. A registry needs `components.json` in every consumer. In a project of
   this topic that file is a finding of the audit; a workspace package
   avoids it.

## Errors and fixes

| Symptom | Cause | Fix |
| --- | --- | --- |
| A popup is covered by a sticky header | App root not isolated | The isolated root of `templates/css/reset.css` |
| Backdrop leaves a strip uncovered on iOS | Fixed backdrop, unpositioned body | Template backdrop rule and the positioned body of `templates/css/reset.css` |
| First test run fails after a new import, the second passes | Vite optimized a new Base UI entry mid-run | `optimizeDeps.include: ["@base-ui/react/**"]` |
| `view` shows `asChild` and `radix-ui` | No `components.json` with a base style | Run it inside a project made with `init -b base` |
| `init` hangs in CI | Preset prompt | `-p <preset>` and `-y` |
| Docs on the website differ from the code | The site shows the newest release | Read `node_modules/@base-ui/react/docs/` |
