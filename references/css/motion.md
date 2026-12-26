# Motion

Read this when something should move, fade or change smoothly: an element
that appears or leaves, a state change, a page change, an effect tied to
scrolling; or when reduced motion must be respected. When to move, how far
and in which direction is [motion-design.md](motion-design.md). Behaviour was run in
Chromium 161 and Firefox 162 on 2026-12-21; support is from web-features
3.51.0.

## Contents

- Reduced motion is part of the design
- What to animate, and what never
- Transitions between states
- Entering and leaving: @starting-style and allow-discrete
- View transitions
- Scroll-driven animations
- Motion that runs on its own
- Errors and fixes

## Reduced motion is part of the design

The token file sets every duration to `0s` for people who ask for less
motion:

```css
@media (prefers-reduced-motion: reduce) {
  :root { --duration-fast: 0s; --duration-normal: 0s; --duration-slow: 0s; }
}
```

1. **Every transition and animation reads a duration token.** Then the one
   block above stops them all. A literal `300ms` in a module keeps moving;
   `css-audit.ts` reports it (`literal-duration`) and reports a project
   that animates without any reduced-motion block (`reduced-motion-missing`).
2. **A zero duration does not stop a scroll-driven animation.** Checked: with
   a `0s` duration a `scroll()` bar stood at its end state at every position,
   and a `view()` reveal still jumped once on entry. Scroll-driven animations go inside
   `@media (prefers-reduced-motion: no-preference)` (below).
3. **View transitions read the tokens too.** The view-transition
   pseudo-elements inherit custom properties from `:root`: an
   `animation-duration: var(--d)` on them gave 400 ms animations in both
   engines.
4. **Reduced means less, not none.** A fade of colour or opacity is not
   movement; replacing a slide with a fade is a good reduced version. The
   zero tokens remove both; a component that needs a fade under reduced
   motion sets its own duration inside a `reduce` block.
5. Checked in `templates/css/styles.browser.test.tsx`: the token read
   `200ms`, and `0s` with reduced motion emulated.

## What to animate, and what never

| Animate | Never animate |
| --- | --- |
| `opacity`, `translate`, `scale`, `rotate`, `transform` | `width`, `height`, `top`, `left`, `margin`, `padding` (layout on every frame) |
| `color`, `background-color`, `border-color`, `outline-color` | `all` (also animates what is added later) |
| `clip-path`, `filter` on small elements | `box-shadow` with a large blur on many elements (paint on every frame; instead: [surfaces.md](surfaces.md)) |
| A registered custom property that several values read | `backdrop-filter` radius |

1. **Name the properties**: `transition: opacity var(--duration-fast)
   var(--ease-out), translate var(--duration-fast) var(--ease-out)`.
   `css-audit.ts` reports `transition: all` and transitions of layout
   properties.
2. **The height of a disclosure** is the one layout animation worth having;
   it uses `interpolate-size` as an enhancement (see
   [native-elements.md](native-elements.md)).
3. **Animate a custom property** only when it is registered: an
   unregistered `--u` jumped from 0 to 100 at once, a registered `<number>`
   interpolated (checked in both engines).

## Transitions between states

```css
.button {
  transition: background-color var(--duration-fast) var(--ease-out),
    scale var(--duration-fast) var(--ease-out);
  &:active { scale: 0.97; }
}
```

1. **Transitions, not keyframes, for a state that can reverse.** A
   transition interrupted halfway reverses from where it is; a keyframe
   animation restarts.
2. **The individual transform properties** (`translate`, `scale`, `rotate`)
   combine without overwriting each other, unlike one `transform` list.
3. **Ease out for things that arrive**, so they settle; a symmetric ease for
   things that move from one place to another.
4. **A press answers at once**: a tap can be over in 50 ms. In that time a `scale` of
   0.9 with `--duration-fast` and `--ease-out` reached 0.92; with 200 ms and a
   linear easing it reached 0.98, which nobody sees (Chromium). Set
   `transition-duration: 0s` on `:active` where the press must always show.

## Entering and leaving: @starting-style and allow-discrete

An element shown with `display` or the top layer (a popover, a dialog) has
no "before" state to transition from. `@starting-style` gives it one, and
`allow-discrete` lets `display` and `overlay` wait for the transition:

```css
[popover] {
  opacity: 0;
  transition:
    opacity var(--duration-normal) var(--ease-out),
    display var(--duration-normal) allow-discrete,
    overlay var(--duration-normal) allow-discrete;
}
[popover]:popover-open { opacity: 1; }
@starting-style {
  [popover]:popover-open { opacity: 0; }
}
```

1. **Put `@starting-style` after the open rule.** It adds no specificity;
   the later rule wins by order.
2. **Entry**: 60 ms after opening, a 300 ms fade was part way through in
   both engines.
3. **Exit**: Chromium kept the popover displayed and fading after
   `hidePopover()`; Firefox 162 hid it at once. A browser without the exit
   transition closes the element at once, which is a finished result: write
   no fallback.
4. **Never start from `scale(0)`**: start at `scale(0.96)` with opacity 0.
   A zero scale reads as a jump.
5. **A `::backdrop` needs the same three states** and its own transition,
   or it snaps while the dialog fades.
6. `@starting-style` and `transition-behavior` are Baseline newly available
   since 2024-08-06; both are enhancements.
7. **Components on Base UI** animate through its transition attributes
   instead (topic `shadcn-base-ui`).

## View transitions

A view transition animates from a snapshot of the old view to the new one.
In React it is started by React or by the router:
`references/react/view-transitions.md`.

1. **Within a page**: `document.startViewTransition(() => update())`, where
   `update` changes the DOM synchronously or returns a promise. It is a
   function in both engines; Baseline newly available since 2025-10-14.
   Feature-test it: `if (!document.startViewTransition) update(); else ...`.
2. **Between pages of one site**: `@view-transition { navigation: auto; }`
   in the CSS of both pages. It applies only to same-origin navigations
   (MDN). Baseline newly available since 2026-12-08, when Firefox 162 added
   it; elsewhere pages change without the animation.
3. **Name the elements that should move** with `view-transition-name`
   (unique on the page at that moment); everything else cross-fades.
4. **Durations from tokens**, so reduced motion stops them:

   ```css
   ::view-transition-group(*),
   ::view-transition-old(*),
   ::view-transition-new(*) { animation-duration: var(--duration-slow); }
   ```

## Scroll-driven animations

```css
@keyframes reveal {
  from { opacity: 0; translate: 0 1.5rem; }
}

@media (prefers-reduced-motion: no-preference) {
  @supports (animation-timeline: view()) {
    .reveal {
      animation: reveal linear both;
      animation-timeline: view();
      animation-range: entry 0% entry 100%;
    }
  }
}
```

1. **Inside the motion query, always**: the duration tokens do not stop
   them. `css-audit.ts` reports `animation-timeline` outside
   `@media (prefers-reduced-motion: no-preference)` as an error.
2. **The base style is the final state**, and the keyframes have only
   `from`. A browser without support, and a reader who asked for less
   motion, then see the content where it belongs.
3. **Write `animation-timeline` after `animation`**: the shorthand resets the
   timeline.
4. **A progress indicator must hide where it cannot work**: a bar frozen at
   zero or full says something false. `.progress { display: none; }` is the
   base; `display: block` stands with the animation inside the motion query and
   `@supports (animation-timeline: scroll())`.
5. **Never on the text being read and never on the first screen**: content
   that moves while it is read, or that waits for a scroll to appear, costs
   more than it gives.
6. Baseline newly available since 2026-10-27; `scripts/css/baseline-check.ts`
   reports a use outside `@supports`.

## Motion that runs on its own

WCAG 2.2 success criterion 2.2.2 (level A): moving, blinking or scrolling
content that starts by itself, lasts more than five seconds and runs beside
other content needs a way to pause, stop or hide it. A carousel that
advances on a timer, a looping background animation and a ticker all need a
pause control, also when reduced motion is not set.

## Errors and fixes

| Symptom | Cause | Fix |
| --- | --- | --- |
| Motion continues with reduced motion on | A literal duration, or a scroll-driven animation | Duration tokens; scroll-driven rules in the `no-preference` query |
| A popover appears without its fade | No `@starting-style` block, or it comes before the open rule | Add it after the open rule |
| The element vanishes before its exit transition | `display` not in the transition with `allow-discrete` | Add `display` and `overlay` with `allow-discrete` |
| A transition of `--progress` jumps | The custom property is not registered | `@property --progress { syntax: "<number>"; ... }` |
| A reveal never shows its content in an old browser | The base style is the hidden state | Base style visible; keyframes `from` only |
