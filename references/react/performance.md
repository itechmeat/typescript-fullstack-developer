# Rendering performance: measure first

Read this when a screen feels slow, typing lags, a list stutters, or
someone proposes `memo`, `useMemo`, virtualization or a state library for
speed. Checked against React 19.3.1, React Compiler 1.0.0 and Vite 8.4.6.

## Contents

- The rule
- How to measure
- Reading the measurement
- Fixes in order
- What not to do

## The rule

No change for speed without a measurement that shows the cost, and the
same measurement after the change. A guessed optimisation adds code,
often hides a rule break from the compiler, and usually fixes nothing:
the docs say a calculation is rarely expensive unless it creates or
loops over thousands of objects.

## How to measure

1. **Measure a production build on a slow machine.** Development renders
   twice under StrictMode and runs extra checks, so its timings mislead.
   Build (`bun run build`), serve the build (`vite preview`), and turn on
   CPU throttling (4x or 6x) in the browser's Performance panel: the
   developer's machine is faster than the users'.
2. **Record the interaction, not the page.** Start a Performance
   recording, do the slow thing once (type five characters, open the
   panel), stop. Look at the long tasks over 50 ms.
3. **React Performance tracks** (React 19.2 and later) appear in the
   browser Performance panel in development builds: a Scheduler track with
   blocking and transition work, and a Components track with render and
   effect durations per component. Use them to see which update and
   which components cost the time, then confirm in the production build.
4. **React DevTools Profiler** shows each commit, which components
   rendered and how long each took. Its Components tab marks compiled
   components with a "Memo" badge.
5. **A single calculation:** wrap it in `console.time` and
   `console.timeEnd` during the interaction. The docs treat a total of
   about 1 ms or more as worth memoizing.
6. **Production profiling:** the profiling build is `react-dom/profiling`
   instead of `react-dom/client`, set as a Vite alias for that build
   only. It adds overhead; never ship it.

## Reading the measurement

| What the profile shows | Likely cause | Go to |
| --- | --- | --- |
| Many components render on each key press | State too high; a context changing often; the compiler skipped a parent | Fixes 1 and 2 |
| One component's own render is long | A heavy calculation or a long list | Fixes 3 and 4 |
| "Cascading update" entries | An effect that sets state after render | [effects.md](effects.md) |
| Long tasks in layout or style, not in React | CSS, large DOM, forced layout from reading sizes | Fewer nodes; CSS containment |
| Time spent waiting on network | Request waterfalls, missing prefetch | [loading-speed.md](loading-speed.md), [data-fetching.md](data-fetching.md) |
| Typing lags while results render | Expensive render tied to an urgent update | Fix 5 |

## Fixes in order

Try them in this order; stop when the profile is good.

1. **Make the compiler compile it.** Run
   `scripts/react/compiler-report.ts`. A skipped component re-renders its
   whole subtree on every parent render. Fix the rule break.
2. **Move state down, or lift content up.** State used by one panel lives
   in that panel, not in the page. A wrapper with state takes the
   expensive part as `children`, which then does not re-render with it.
   Split a context that changes often, see [state.md](state.md).
3. **Do less work per render.** Compute once per change instead of per
   item, move constant data to module level, use a map by id instead of
   `find` in a loop.
4. **Render less.** Paginate, or virtualize a list of thousands of rows so
   only the visible ones exist in the DOM. Virtualization changes
   keyboard and find-in-page behaviour; test both.
5. **Keep urgent updates cheap.** Wrap the expensive update in a
   transition, or pass a deferred value to the expensive child (see
   [async-rendering.md](async-rendering.md)). The input stays responsive
   and the old result stays visible meanwhile.
6. **Split code** that the first screen does not need with `lazy`, by
   route or heavy panel; the bundle is the first cost a user pays (see
   [loading-speed.md](loading-speed.md)).

## What not to do

1. Do not add `memo`, `useMemo` or `useCallback` with the compiler on.
   If the profile shows a compiled component rendering too much, the
   cause is upstream (state placement, context, a skip), not the missing
   wrapper.
2. Do not add a state library for speed before a profile shows context
   re-renders as the cost and splitting did not help.
3. Do not debounce a controlled input's state to "make typing faster";
   defer the expensive part instead. A debounce on the request belongs in
   the query input, not in the field.
4. Do not judge by render count alone. A cheap component that renders
   often is fine; the profile's time is what matters.
5. Do not remove StrictMode or test in development to "see" production
   speed.
