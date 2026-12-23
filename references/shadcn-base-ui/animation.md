# Animation with CSS and the transition attributes

Read this when a popup, panel or message should animate in or out, when
reduced motion must be respected, when an animation library is involved,
or when tests wait on animations. Checked against `@base-ui/react` 1.10.0
in Chromium.

## Contents

- How Base UI waits for an exit
- The default: a transition between two attribute states
- Keyframe animations
- Origins, sides and sizes
- Reduced motion
- Animation libraries and manual unmounting
- Animations in tests
- Mistakes

## How Base UI waits for an exit

When a popup closes, `open` becomes `false` at once, but the popup stays
in the DOM with `[data-closed]` and `[data-ending-style]` until its
running animations finish; then it is removed (or hidden with
`keepMounted`) and `onOpenChangeComplete(false)` fires. Checked with a
300 ms opacity transition: 30 ms after Escape the popup was still there
with `data-closed data-ending-style`, after 400 ms it was gone.

On open, the popup mounts with `[data-starting-style]` for its first
frame, which is then removed, so a transition runs from the starting
values to the normal ones.

## The default: a transition between two attribute states

```css
.popup {
  transform-origin: var(--transform-origin);
  transition:
    opacity var(--duration-normal) var(--ease-out),
    scale var(--duration-normal) var(--ease-out);

  &[data-starting-style],
  &[data-ending-style] {
    opacity: 0;
    scale: 0.96;
  }
}
```

1. **Transitions, not keyframes, by default.** A transition reverses from
   wherever it is: a popup closed halfway through opening shrinks back
   smoothly. A keyframe animation restarts from its first frame and jumps.
2. **One rule for both directions.** The closed look is written once,
   under both attributes. Different enter and exit looks are possible by
   giving each attribute its own block.
3. **Animate `opacity`, `scale`, `translate`, `transform`.** They do not
   cause layout. Height of an accordion or collapsible panel uses its
   variable (below).
4. **The backdrop animates the same way** with its own transition.
5. **Durations come from tokens** (`--duration-fast`, `--duration-normal`),
   so reduced motion is one rule in the token file.

## Keyframe animations

`[data-open]` and `[data-closed]` are present for the whole open and
closing phases; keyframes can hang on them:

```css
.popup[data-open] { animation: popup-in var(--duration-normal) var(--ease-out); }
.popup[data-closed] { animation: popup-out var(--duration-normal) ease-in; }
```

Base UI waits for keyframe animations on close as it does for
transitions. Use them for motion a transition cannot express (a shake, a
multi-step entrance), not for a fade.

## Origins, sides and sizes

1. **`transform-origin: var(--transform-origin)`** makes an anchored popup
   grow out of its trigger. The positioner computes it for the side used.
2. **Slide by `data-side`**: a popup that flipped to the top must slide
   down, not up.

   ```css
   .popup[data-side="bottom"][data-starting-style] { translate: 0 -4px; }
   .popup[data-side="top"][data-starting-style] { translate: 0 4px; }
   ```

   Name `translate` in the popup's `transition` too; without it the popup jumps.

3. **A select overlapping its trigger has `data-side="none"`**; give it a
   fade without a slide or scale origin.
4. **Panel height**: an accordion or collapsible panel sets
   `height: var(--accordion-panel-height)` (or
   `var(--collapsible-panel-height)`), `overflow: hidden`, a `height`
   transition, and `height: 0` under `[data-starting-style]` and
   `[data-ending-style]`.
5. **`data-instant`** marks a popup whose motion should be instant, with
   the cause as its value: `click` and `dismiss` on most popups, `focus`,
   `group`, `trigger-change` or `delay` (tooltips) on some. A menu opened from
   the keyboard had `data-instant="click"`, one opened with the mouse had none. Turn the transition off under it where the
   motion would look wrong, for example a tooltip that moves from one
   trigger to the next.

## Reduced motion

`templates/css/tokens.css` (topic `css`) sets the duration tokens to `0s`
under `@media (prefers-reduced-motion: reduce)`. Every transition that
reads the tokens then has no duration, Base UI finds no running animation,
and the popup unmounts at once. Write no other reduced-motion rule in a
module; a module with a literal `150ms` escapes it.

## Animation libraries and manual unmounting

Base UI detects CSS transitions and animations on the popup element, and
animations of JavaScript libraries that animate `opacity`. For a library:

1. **Popup removed when closed**: control `open`, put `keepMounted` on the
   portal so Base UI does not remove it first, render the popup through
   the library's element with `render`, and let the library's exit
   presence remove it.
2. **Popup kept in the DOM**: `keepMounted`, `render` the library's
   element, animate from the `open` state.
3. **An exit Base UI cannot detect** (no opacity change, or something else
   than an animation must finish): call `eventDetails.preventUnmountOnClose()`
   in `onOpenChange` when it closes, then `actionsRef.current.unmount()`
   when the exit is over. Waiting for async work before closing: keep
   `open` controlled and `true`, `await`, then call
   `preventUnmountOnClose()` and set `open` to `false`, in that order.

Plain CSS covers the needs of a component library; add a library only for
motion CSS cannot express, and only with the steps above.

## Animations in tests

1. **A real browser runs the transitions.** Tests that assert a popup is
   gone must poll: `await expect.element(dialog).not.toBeInTheDocument()`
   waits, an immediate `query()` after closing sees the closing popup.
2. **`globalThis.BASE_UI_ANIMATIONS_DISABLED = true`** makes Base UI skip
   the wait (checked: a dialog with a 300 ms transition was gone 20 ms
   after Escape). Set it in a test setup file only when slow transitions
   make the suite slow; with the template durations it is not needed.
3. **A test environment without `Element.getAnimations`** skips the wait
   too, which hides an exit animation that never ends. Prefer the browser.

## Mistakes

| Mistake | What happens | Instead |
| --- | --- | --- |
| Utility animation classes from generated code | Not in this stack; nothing animates | A transition on the transition attributes |
| `[data-state="open"]` as the open selector | Never matches | `[data-open]` or the transition attributes |
| `transition: all` | Animates layout properties and colours on theme switch | Name the properties |
| A literal duration in a module | Ignores reduced motion | `var(--duration-normal)` |
| `setTimeout(unmount, 150)` | Breaks when the duration changes | `onOpenChangeComplete` or `preventUnmountOnClose` |
