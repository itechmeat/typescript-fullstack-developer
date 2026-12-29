# React: overview and workflow

Read this file first for any work that writes, changes or reviews React
components or hooks. It gives the rules that always hold and says which
other file of the folder a task needs.

Every fact in this folder was checked against React 19.3.1 (the newest
release on 2026-12-23) with `@types/react` 19.3.4, React Compiler
(`babel-plugin-react-compiler`) 1.0.0, TanStack Query 5.109.0, Vite
8.4, `@vitejs/plugin-react` 6.4.0, Vitest 5.1.2, Oxlint 1.100.0,
TypeScript 7.1.2 and Bun 1.5.0. A fact that changed in a 19.x minor says
so. When the project pins an older React, check a fact before relying on
it: `bun pm ls react`, then the release post of that minor on react.dev.

## Contents

- Which file to read
- Rules that always apply
- The default stack
- Mistakes agents make
- Tools of this topic

## Which file to read

| Task | File |
| --- | --- |
| Typing props and children, `ref` as a prop, generic components, slots, render props, compound components | [components.md](components.md) |
| Purity, the rules of React, lists and keys, conditional output, StrictMode, identity of state by position | [rendering.md](rendering.md) |
| Where state lives, minimal state, derived values, reducers, context and its cost, external stores | [state.md](state.md) |
| Whether to write an effect, cleanup, dependencies, `useEffectEvent`, custom hooks | [effects.md](effects.md) |
| `useRef`, DOM refs, ref callbacks with cleanup, `useImperativeHandle`, portals, focus | [refs-and-dom.md](refs-and-dom.md) |
| Event typing, forms, actions, `useActionState`, `useFormStatus`, `useOptimistic` | [events-and-forms.md](events-and-forms.md) |
| Transitions, `useDeferredValue`, `Suspense`, `use`, `lazy`, error boundaries, root error callbacks, `Activity` | [async-rendering.md](async-rendering.md) |
| A screen with a count, a badge, a filter or pages; loading, empty, no matches, partial and failed data; a screen that contradicts itself | [screen-states.md](screen-states.md) |
| Loading and changing server data, query keys, mutations, prefetching | [data-fetching.md](data-fetching.md) |
| React Compiler setup, what it changes, skips, directives, manual memoization | [compiler.md](compiler.md) |
| A slow screen: measuring, the profiler, what to fix first | [performance.md](performance.md) |
| A page that appears late: chains of requests, heavy parts, what to fetch first | [loading-speed.md](loading-speed.md) |
| A change of the view that should move: `ViewTransition`, shared elements, direction | [view-transitions.md](view-transitions.md) |
| Dates, prices, counts, sorting names, number fields | [locale-and-formatting.md](locale-and-formatting.md) |
| What every component owes to keyboard and screen reader users | [accessibility.md](accessibility.md) |
| Component tests by behaviour | [testing.md](testing.md) |
| Server Components, `"use client"`, Server Functions: what a Vite app needs to know | [server-components.md](server-components.md) |
| A whole feature or review, step by step; the meaning of a word | [workflow.md](workflow.md) |

## Rules that always apply

1. **Render is pure.** A component returns the same output for the same
   props, state and context, and changes nothing outside itself while
   rendering: no mutation of props or state, no request, no `Math.random`
   or `Date.now` in output, no ref read. StrictMode renders twice in
   development to show violations. See [rendering.md](rendering.md).
2. **Store the minimum, derive the rest.** A value that can be computed
   from props or state is computed during render, never copied into state
   and never kept in sync by an effect. See [state.md](state.md).
3. **An effect is for an external system only.** A subscription, a timer,
   a non-React widget, a connection. Not for derived values, not for
   reacting to a user event, not for fetching. Every effect that starts
   something returns a cleanup. See [effects.md](effects.md).
4. **Server data lives in the query cache.** Components read it through
   query options from one module per resource and never call `fetch`
   themselves. See [data-fetching.md](data-fetching.md).
5. **Keys are stable ids from the data.** Never the array index of a list
   that can change order, never `Math.random()` or a fresh UUID in render.
   See [rendering.md](rendering.md).
6. **No manual memoization by default.** With the compiler on, write plain
   code. `useMemo` and `useCallback` stay only where a value must be
   stable for an effect, with a comment that says so. `memo` is not added.
   See [compiler.md](compiler.md).
7. **Measure before optimising.** No performance change without a
   profile that shows the cost and the same profile after the change. See
   [performance.md](performance.md).
8. **Every interactive element is reachable and named.** Native elements
   first, a visible label for every input, errors tied to their field,
   focus managed after dialogs and route changes. See
   [accessibility.md](accessibility.md).
9. **Lint the rules of React as errors.** Copy
   `templates/react/oxlintrc.react.json` into the Oxlint config. A rule is
   not silenced to make code pass; the code is changed.
10. **Composition over configuration.** A component takes `children` or
    named slots before it takes a tenth boolean prop. See
    [components.md](components.md).
11. **Test what the user sees.** Queries by role and accessible name,
    interaction through real events in a real browser, `fetch` stubbed at
    the network edge. See [testing.md](testing.md).

## The default stack

One default per decision. Name an alternative only when the default
cannot be used, and say why.

| Decision | Default | Reason |
| --- | --- | --- |
| Rendering | Client-rendered single-page app built by Vite, `createRoot` | No server runtime for the UI; the API is a separate service. The skill does not cover server-rendered frameworks: there the documentation of the framework goes first |
| Memoization | React Compiler 1.0.0, pinned to an exact version | It memoizes more precisely than hand-written `useMemo`; see [compiler.md](compiler.md) |
| Server data | TanStack Query 5 through one `fetchJson` that parses with Zod | Cache, deduplication, cancellation and retries that effects do not give; see [data-fetching.md](data-fetching.md) |
| Client state | `useState`, then `useReducer`, then context; no store library | Most "global state" is server data, which the query cache already holds |
| Forms | `<form action>` with `useActionState`, uncontrolled inputs | Pending state, reset and errors without effects; see [events-and-forms.md](events-and-forms.md) |
| Loading and errors | `Suspense` and an error boundary per region | Components read data that is always there; see [async-rendering.md](async-rendering.md) |
| Building blocks | Base UI primitives the shadcn way, plain CSS or CSS Modules | Accessible behaviour comes with the primitive; styles stay in CSS files |
| Tests | Vitest browser mode, by role and visible text | See [testing.md](testing.md) |
| Lint | Oxlint with the React rules of `templates/react/oxlintrc.react.json` | The compiler's checks as lint errors before the build |

## Mistakes agents make

| Mistake | Why it is wrong | File |
| --- | --- | --- |
| `useEffect(() => setFull(a + b), [a, b])` | An extra render with a stale value first; compute during render | [effects.md](effects.md) |
| `useState(props.value)` kept as a copy | Ignores later prop changes; read the prop or reset with a `key` | [state.md](state.md) |
| `key={index}` or `key={Math.random()}` | State and input jump to the wrong row, or every row remounts | [rendering.md](rendering.md) |
| `fetch` in `useEffect` with `useState` for data, loading, error | Races, no cache, no cancellation, double requests in StrictMode | [data-fetching.md](data-fetching.md) |
| `useMemo` and `useCallback` around everything | Noise the compiler already covers; hides real skips | [compiler.md](compiler.md) |
| A component defined inside another component | A new type every render: its state and DOM reset each time | [rendering.md](rendering.md) |
| `forwardRef`, `<Ctx.Provider>`, `useFormState`, `defaultProps` | Legacy or removed in React 19; the scan reports them | [components.md](components.md) |
| A `div` with `onClick` as a button | Not focusable, not announced, no keyboard | [accessibility.md](accessibility.md) |
| A context holding fast-changing state at the root | Every consumer re-renders on each change | [state.md](state.md) |
| `"use client"` in a Vite app | Means nothing without a server-components bundler; Vite drops it | [server-components.md](server-components.md) |
| Testing state, hooks or class names | Tests that pass while the screen is broken | [testing.md](testing.md) |

## Tools of this topic

Templates (copy, then edit the block marked `SUBJECT`). They pass as
copied in one project with `react`, `react-dom`, `@tanstack/react-query`,
`zod`, `fast-check`, the Vite and Vitest setup of those topics and `vitest-browser-react`:
`bun run typecheck` (the `typecheck` script of the topic `typescript`,
[../typescript/compiler-config.md](../typescript/compiler-config.md)) and
`bun run test` (Vitest; component tests need its browser mode, so
`bun test` is not their runner).

| Template | What it gives |
| --- | --- |
| `templates/react/app-root.tsx` | `createRoot` with StrictMode, one QueryClient and the three error callbacks |
| `templates/react/app-root.browser.test.tsx` | Its test: a caught error is reported once |
| `templates/react/react-plugins.ts` | The Vite plugins with React Compiler 1.0.0 through `@rolldown/plugin-babel` |
| `templates/react/oxlintrc.react.json` | The React, hooks and accessibility rules of Oxlint as errors |
| `templates/react/fetch-json.ts` | One `fetch` wrapper: non-2xx throws `HttpError`, body parsed by a Zod schema, signal passed on |
| `templates/react/query-client.ts` | QueryClient defaults (stale time, retry policy) and a test client |
| `templates/react/private-queries.ts` | `privateKey` puts the user into the key, `forgetPrivate` removes every private answer |
| `templates/react/subject-queries.ts` | Query key factory, `queryOptions`, a mutation that invalidates |
| `templates/react/subject-queries.test.ts` | Tests of the data layer on Node against a stubbed `fetch` |
| `templates/react/screen-state.ts` | One tagged union for a screen that shows data, and one summary with every number and sentence of it |
| `templates/react/screen-state.test.ts` | Its laws with fast-check on Node, each with the fault it catches |
| `templates/react/subject-page.ts` | The query of that screen: a page that says what it covers, the filter stored with the answer |
| `templates/react/SubjectScreen.tsx` | A whole screen: headline, badge, status line and list from one summary, retry, clear, skeleton |
| `templates/react/subject-screen.module.css` | Its CSS Module |
| `templates/react/SubjectScreen.browser.test.tsx` | Its tests in a real browser: the parts agree for generated answers, focus, announcements, failed refetch |
| `templates/react/SubjectList.tsx` | A region with `useSuspenseQuery`, `Suspense`, an error boundary and a deferred search |
| `templates/react/subject-list.module.css` | Its CSS Module |
| `templates/react/SubjectList.browser.test.tsx` | Its tests in a real browser: load, search, failure and retry, empty |
| `templates/react/SubjectForm.tsx` | A form with an action, `useActionState`, Zod, a mutation, accessible errors |
| `templates/react/SubjectForm.browser.test.tsx` | Its tests by what the user types and reads |
| `templates/react/ErrorBoundary.tsx` | The one class component: fallback, reset, reset keys |
| `templates/react/ErrorBoundary.browser.test.tsx` | Its tests |
| `templates/react/subject-reducer.ts` | A reducer over a closed action union, ids instead of copies |
| `templates/react/subject-reducer.test.ts` | The reducer tested as a pure function |
| `templates/react/render-with-providers.tsx` | The render helper of component tests with a fresh QueryClient |

Scripts (run with Bun, read the output, not the source):

| Script | What it does |
| --- | --- |
| `scripts/react/compiler-report.ts` | Runs the project's React Compiler over its files and lists every component or hook it skipped, with the reason. Exit 1 when one was skipped |
| `scripts/react/react-scan.ts` | Finds removed and legacy React API, unstable keys, fetching in effects, state copies of props, inline query keys and directives that do nothing, plus a version check of the project. Exit 1 on errors |

Asset:

| Asset | What it is |
| --- | --- |
| `assets/react/scan-rules.json` | The rule list `react-scan.ts` reads: pattern, severity, message, fix, and the reference that explains it |
