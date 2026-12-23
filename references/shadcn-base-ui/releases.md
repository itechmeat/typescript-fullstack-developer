# Keeping up with Base UI and shadcn releases

Read this before upgrading `@base-ui/react`, when a component behaves
differently after an install, when a preview component is considered, or
when the shadcn reference of a rewritten component may have changed.
Versions as of 2026-12-21: `@base-ui/react` 1.10.0 (2026-12-18), shadcn
CLI 4.24.1.

## Contents

- Where the facts are
- How Base UI releases
- Preview components
- Upgrading Base UI
- Following the shadcn reference
- Breaking changes since 1.0 that old code still shows

## Where the facts are

| Question | Source |
| --- | --- |
| Newest version | `bun pm view @base-ui/react version`, `bun pm view shadcn version` |
| What changed in a Base UI release | `node_modules/@base-ui/react/docs/react/overview/releases/v<x-y-z>.md` after install; before install `https://base-ui.com/react/overview/releases/v<x-y-z>.md` |
| The API of the installed version | `node_modules/@base-ui/react/docs/react/components/<name>.md` and the `.d.ts` files next to each part |
| The list of all pages | `https://base-ui.com/llms.txt` (markdown index) |
| What the shadcn reference looks like now | `shadcn view <item>` in the scratch reference project |

The pages of both sites are served as markdown when `.md` is appended to
the path, which is easier to read and diff than the HTML.

## How Base UI releases

1. **Minor releases about monthly** since 1.0.0 (2025-12-11): 1.1.0 in
   January 2026 through 1.10.0 in December 2026. Patch releases are rare
   (1.4.1).
2. **A minor release adds parts and props and fixes behaviour.** Notes are
   grouped by component, with a "General changes" section for what affects
   every popup (focus, animation timing, events).
3. **Behaviour fixes change what tests see.** 1.10.0 changed, among
   others, Escape to close only the topmost layer, events from portaled
   popups to reach React ancestors once instead of twice, and focus to stay
   in a modal popup when Tab is pressed faster than a frame. A test that
   relied on the old behaviour fails after the upgrade; read the note
   before changing the test.

## Preview components

A component marked "preview" is exported under a `Preview` name and may
change in any minor release:

```ts
import { ListboxPreview } from "@base-ui/react/listbox";          // 1.10.0
import { PasswordFieldPreview } from "@base-ui/react/password-field"; // 1.10.0
```

1. **When it becomes stable the export is renamed**, which breaks the
   import: `OTPFieldPreview` became `OTPField` in 1.6.0; `Drawer` left
   preview in 1.3.0.
2. **Preview parts inside stable components** are marked in the notes too:
   the menu and select filtering parts (`FilterProvider`, `Input`,
   `Clear`, `Empty`) are preview in 1.10.0.
3. Use a preview component only behind a wrapper of the project, so the
   rename touches one file, and list it in the upgrade notes of the
   project.

## Upgrading Base UI

```
- [ ] 1. bun <skill>/scripts/shadcn-base-ui/upgrade-check.ts      lists the notes for the components in use
- [ ] 2. Read every listed line; mark the ones that change behaviour the product relies on
- [ ] 3. bun add @base-ui/react@<version> (an exact version; the lockfile is frozen in CI)
- [ ] 4. bun run typecheck                                           renamed exports and changed types show here
- [ ] 5. bun run test                                                behaviour changes show here
- [ ] 6. bun <skill>/scripts/shadcn-base-ui/style-hooks-check.ts     hooks that were renamed or removed show here
- [ ] 7. Use the changed components in the browser
```

1. **Upgrade one minor at a time when several are pending**, so a broken
   test points at one set of notes.
2. **`style-hooks-check.ts` reads the hooks of the installed version**
   (it says when it finds none and uses the list of the skill), so
   running it after the install compares the CSS with the new release.
3. Regenerate `assets/shadcn-base-ui/style-hooks.json` of this skill with
   `style-hooks-check.ts --dump` when the skill itself moves to a new
   version.

## Following the shadcn reference

The registry items are fetched from the shadcn site at run time; the code
`view` prints can change without a CLI release.

1. **Write the source into the component's header**: "Rewritten from the
   shadcn `select` item, base style, CLI 4.24.1, 2026-12-21."
2. **On a review of the library**, print the item again in the scratch
   project and compare the anatomy and props, not the classes: a new part,
   a new prop or a changed default is worth porting; a changed utility
   class is not.
3. The shadcn changelog page (`/docs/changelog`) announces new components
   and CLI features; read it when the CLI's major version changes.

## Breaking changes since 1.0 that old code still shows

| Old code | Since | Now |
| --- | --- | --- |
| `@base-ui-components/react` | its last release is 1.0.0-rc.0, marked deprecated "Package was renamed to @base-ui/react" | `@base-ui/react` |
| Popup without `Portal`, `keepMounted` on the popup or positioner | 1.0.0-alpha.5 | `Portal` is required; `keepMounted` is on the `Portal` |
| `DrawerPreview` | 1.3.0 | `Drawer` |
| OTP field `sanitizeValue()` | 1.5.0 | `normalizeValue()` |
| `OTPFieldPreview` | 1.6.0 | `OTPField` |
| `actionsRef` to keep a popup mounted | 1.9.0 | `eventDetails.preventUnmountOnClose()`, then `actionsRef.current.unmount()` |

`scripts/shadcn-base-ui/component-audit.ts` reports the old package name;
the type check reports the renamed exports.
