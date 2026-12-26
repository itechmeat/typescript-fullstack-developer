# When things move, how far and where to

Read this when deciding whether something should move, how long, from where and in
which direction; for a list that changes, a panel that grows, or a marker that
travels to the active tab; or when motion feels slow, restless or random. The CSS
of transitions, view transitions and scrolling is in [motion.md](motion.md). Code
was run in Chromium 161 and Firefox 162 on 2026-12-26, Safari was not run. The rules
without code are judgement: advice from design practice, not checked facts.

## Contents

- Two kinds of motion
- Leaving is faster than arriving
- Where a move starts and where it goes
- The same thing changes its size
- A list has three motions
- A marker that travels
- Staged moments
- Springs and overshoot
- Results nobody can see
- A check

## Two kinds of motion

1. **Motion that answers a person**: press, open, expand, reorder, confirm. It shows
   what changed and where it went. Short, and welcome everywhere.
2. **Motion nobody asked for**: entrances, reveals, loops. A page gets one such moment
   (below).
3. **State and data change at once, the picture follows.** The handler sets the state,
   sends the request and updates `aria-expanded` first. Nothing waits for
   `transitionend` to become true: a skipped animation would then lose the change.
4. **New input wins.** A transition turns around from where it is. A keyframe animation
   starts again, so it is for things that happen once.
5. The more often an action is done, the shorter its motion. What is done a hundred
   times a day from the keyboard has none.

## Leaving is faster than arriving

Someone who closes a thing is done with it. Leaving takes about 60 to 70% of the
time of arriving and accelerates; arriving slows down to a stop.

```css
/* In the token file: --ease-in: cubic-bezier(0.64, 0, 0.78, 0); */
.panel {
  opacity: 0;
  translate: 0 0.5rem;
  transition-property: opacity, translate;
  transition-duration: calc(var(--duration-normal) * 0.65); /* leaving */
  transition-timing-function: var(--ease-in);

  &[data-open] {
    opacity: 1;
    translate: 0 0;
    transition-duration: var(--duration-normal); /* arriving */
    transition-timing-function: var(--ease-out);
  }
}
```

1. **A transition takes its timing from the state it goes to.** The base rule therefore
   holds the way out, the open rule the way in: 200 ms in and 130 ms out in both engines.
2. With reduced motion the `calc()` gave `0s`, like the token.
3. `--ease-in` is for leaving only. On something that arrives or answers a press, it
   starts slowly and feels late.

## Where a move starts and where it goes

1. **From what was touched.** A menu grows out of its button (`transform-origin` at that
   side), a detail out of its row. What else changes follows a little later and moves less.
2. **One direction for a change, and the way back mirrors it.** The next step comes from
   the end side, going back returns it there. A panel leaves to the side it came from.
3. **Forward and back are types of one view transition**:

   ```css
   main { view-transition-name: page; }
   @keyframes from-end { from { translate: 2rem 0; } }
   @keyframes from-start { from { translate: -2rem 0; } }
   html:active-view-transition-type(forward)::view-transition-new(page) { animation-name: from-end; }
   html:active-view-transition-type(back)::view-transition-new(page) { animation-name: from-start; }
   ```

   `document.startViewTransition({ update, types: ["back"] })` chose the second in both
   engines. Types are newly available since 2026-01-13. `translate` has no logical form:
   swap the two under `:dir(rtl)`. In React: `references/react/view-transitions.md`.
4. **Going back also restores the scroll position**, or the mirrored move ends in the wrong
   place: `references/routing/focus-scroll-title.md`, "Scroll".

## The same thing changes its size

A button that opens into a panel, a card that grows into its detail: move the one thing
instead of fading one picture into another. A cross-fade of two sizes leaves a ghost.

```css
.detail { view-transition-name: detail; }
::view-transition-old(detail) { display: none; }
::view-transition-new(detail) { animation: none; }
::view-transition-group(detail) { animation-duration: var(--duration-slow); }
```

Only the group was animated then, its place and its size, and the new content showed at
once; by default two fades ran as well (both engines). Text is stretched on the way:
keep it short, or fade the text and move the frame. When the content itself is
replaced, the cross-fade is right.

## A list has three motions

What leaves fades out, what arrives fades in, what stays slides to its new place. One
fade over the whole list hides what changed.

```css
.row { view-transition-class: row; } /* and one view-transition-name for each row */
@keyframes row-in { from { opacity: 0; translate: 0 0.5rem; } }
@keyframes row-out { to { opacity: 0; } }
::view-transition-group(.row) { animation-duration: var(--duration-normal); }
::view-transition-new(.row):only-child { animation-name: row-in; }
::view-transition-old(.row):only-child { animation-name: row-out; }
```

`:only-child` is the test: a row that arrives has no old picture, a row that leaves has no
new one. With one row removed, one added and two moved, each got its own animation in
both engines.

## A marker that travels

The line under the active tab is one thing that moves, not one that goes out and
another that lights up.

```css
.tabs { position: relative; display: flex; gap: var(--space-s); }
.tab[aria-selected="true"] { font-weight: 600; }

@supports (anchor-name: --active-tab) {
  .tab[aria-selected="true"] { anchor-name: --active-tab; }
  .tabs::after {
    content: ""; position: absolute; position-anchor: --active-tab;
    inset-inline: anchor(start) anchor(end); inset-block-end: 0;
    border-block-start: 2px solid var(--primary);
  }
  .tabs:focus-within::after {
    /* css-audit-ignore transition-layout: one absolute line, and only insets can follow an anchor */
    transition: inset-inline var(--duration-normal) var(--ease-out);
  }
}
```

1. **Chromium slides the line, Firefox 162 puts it in its new place at once.** Transitions
   of `anchor()` are not in Baseline; the jump is a finished result.
2. **The first placement did not move**, in both engines.
3. **The transition stands only while a tab has the focus**, which a click gives it too.
   Set all the time, the line ran after the text when the font size changed.
4. The active tab has a second sign, such as its weight: the line is missing without
   anchor positioning. The line is a border, because forced colours take a background away.
5. Two lists on one page each found their own active tab without `anchor-scope`: an
   anchor counts only inside the positioned element that holds the marker.
6. **A plate behind the tile under the pointer** is the same: `anchor-name` on
   `.tile:hover`, `inset: anchor(inside)` and `z-index: -1` on the plate, and
   `isolation: isolate` on the grid. Each tile keeps its own focus ring.

## Staged moments

1. **One moment for a page**: the opening, or one picture that unfolds. The same fade and
   rise on every section is what a page does when nobody decided.
2. **A row of things that enter one by one** ends early: at most five steps, 40 ms apart,
   and 600 ms for all.

   ```css
   .item { transition-delay: calc(min(var(--index), 5) * var(--duration-fast) / 3); }
   ```

   The delay comes from a token too. A literal `40ms` stays with reduced motion, and the
   content appears late without a reason.
3. Only on the first visit: not after a filter, a refresh or the way back.
4. Content is visible without the animation: the base style is the end state.
5. Text that is being read, buttons and fields stay still while the page scrolls.

## Springs and overshoot

1. **Overshoot shrinks with the area.** A sheet, a dialog or a page passes its end by 1 to
   2% at most; a check mark, a badge or a switch may reach 10 to 20%.
2. No bounce by default. It fits something small that was thrown, switched or won.
3. **A spring is an easing and a duration together.**
   `bun <skill>/scripts/css/spring-easing.ts slide --for large` prints both for the token
   file, with a `cubic-bezier()` for browsers without `linear()` and the zero for reduced
   motion, and reports an overshoot that is too large for the size; `--presets` lists the
   feels. Change neither the stops nor the duration alone: it is then no spring.
4. For `translate`, `scale` and `rotate`: opacity cannot pass 1. A CSS spring has no
   start speed, so the throw of a gesture needs a script.
5. Moved by the printed curves, an element stayed within 0.55% of the way from the true
   spring in both engines.

## Results nobody can see

A copy to the clipboard, a save in the background, a message that was sent: a short text
names the result, "Link copied", not "Success". It stands where the person looks, for
some seconds, in an `<output>` element, so that a screen reader says it too
(`references/react/accessibility.md`, "Announcing changes"). An icon that turns into a check
mark is an addition, not a replacement.

## A check

```
- [ ] Watched at normal speed, then backwards: close, undo, back
- [ ] Pressed fast several times: nothing jumps to its start, no state is lost
- [ ] Reduced motion: every state is reached at once, nothing waits for a delay
- [ ] Each move starts at what was touched; the way back is its mirror
- [ ] No more than one moment that nobody asked for
```
