# React Compiler and memoization

Read this when setting up the compiler, when deciding whether to write
`useMemo`, `useCallback` or `memo`, when a component is slow although the
compiler is on, or when the compiler skips a component. Checked against
`babel-plugin-react-compiler` 1.0.0 (the newest release on 2026-12-21),
React 19.3.1, Vite 8.4.6, `@vitejs/plugin-react` 6.4.0 and
`@rolldown/plugin-babel` 0.3.2.

## Contents

- What the compiler does
- Setup with Vite
- What changes in the code
- When the compiler skips a function
- Manual memoization that stays
- Directives and options
- Libraries that break memoization

## What the compiler does

The compiler rewrites components and hooks at build time so that values,
callbacks and JSX are reused while their inputs are unchanged. A parent's
render then no longer re-renders children whose props did not change,
and calculations are not repeated. It does this only for code that
follows the rules of React; it cannot make an impure component correct.

## Setup with Vite

1. Install: `bun add -d -E babel-plugin-react-compiler` and
   `bun add -d @rolldown/plugin-babel @babel/core@7`. Without the last one
   Babel 8 is installed, and with it the compiler 1.0.0 skips every component
   with a default value in a destructuring, without a message (run). Pin the
   compiler to an exact version: the release post of 1.0 recommends it unless
   test coverage is good, because a new compiler version can change the
   output. Upgrade it on purpose and run the tests.
2. In `@vitejs/plugin-react` 6 the inline `babel` option was removed. The
   compiler runs through `@rolldown/plugin-babel` with the preset the
   React plugin exports. Copy `templates/react/react-plugins.ts`:

   ```ts
   plugins: [react(), babel({ presets: [reactCompilerPreset()] })]
   ```

3. React 19 needs no runtime package; the compiled code imports
   `react/compiler-runtime` from React itself.
4. Verify: React DevTools shows a "Memo" badge with a sparkle next to
   compiled components, `scripts/react/compiler-report.ts` lists what was
   skipped, and `grep -c compiler-runtime` over the files of
   `bunx vite build --minify false --outDir <scratch folder>` is not 0
   (0 without the compiler; run with Vite 8.4.6). `memo_cache_sentinel` proves
   nothing: React DOM contains it.
5. The test config uses the same plugins, or component tests run
   uncompiled code (the topic `vitest`, `mergeConfig` with the Vite
   config).

## What changes in the code

1. **New code has no `useMemo`, `useCallback` or `memo`.** The compiler
   memoizes more precisely than hand-written dependency lists. The docs
   recommend relying on it for new code.
2. **Existing memoization stays** until removed with tests: the docs say
   removing it can change the compiled output.
3. **Inline functions and objects in JSX are fine.** The `react_perf`
   rules of Oxlint that report them are off in
   `templates/react/oxlintrc.react.json` for this reason.
4. **Following the rules of React is now a performance matter.** A
   component that breaks them is skipped and runs unmemoized, with no
   message in the build.

## When the compiler skips a function

With the default `panicThreshold: "none"` the compiler leaves a function
it cannot handle exactly as written and the build stays green. Find the
skips with `scripts/react/compiler-report.ts`, which runs the project's
own compiler over its files and lists each skipped function with the
reason. Exit 1 means at least one was skipped.

Reasons seen with 1.0.0 (checked on probe files):

| Reason printed | Cause | Fix |
| --- | --- | --- |
| `Cannot access refs during render` | `ref.current` read or written in the body | Move it into a handler or effect; use state if it is shown |
| `This value cannot be modified` | Assignment to a prop or a value from a hook | Copy, then change the copy |
| `Hooks must always be called in a consistent order` | Hook in a condition or loop | Move the hook up or split the component |
| `Calling setState during render may trigger an infinite loop` | Unconditional `set` in the body | Compute the value instead |
| `Support value blocks (conditional, logical, optional chaining, etc) within a try/catch statement` | `?.`, `??`, `&&` or `?:` inside a `try` block | Move the expression out of the `try`, or use `.catch()` on the promise |

1. Fix the code; never wrap a skipped component in `memo` or its values
   in `useMemo` to make up for it.
2. Some breaks compile anyway: `Math.random()` in output, a component
   defined inside another, a mutating method call such as `items.sort()`
   on a prop (checked). The lint rules of the template catch the first
   two; review catches the third.
3. `panicThreshold: "all_errors"` fails the build on every diagnostic. It
   is for a one-off local investigation, not for the build config; the
   docs say production builds always use `"none"`.

## Manual memoization that stays

1. **An effect dependency that must keep its identity** across renders
   where the compiler cannot prove it (a skipped component, a value from
   a library): `useMemo` or `useCallback`, with a comment naming the
   effect. This is the use the docs keep for them.
2. **A context value or prop passed into code the compiler does not
   compile** (a library that compares props by identity).
3. Nothing else. `memo` around a component is not added in new code.

## Directives and options

1. `"use no memo"` as the first statement of a function turns the
   compiler off for it. It is a temporary escape for a function the
   compiler breaks, with a comment that names the bug; remove it when the
   cause is fixed.
2. `compilationMode` defaults to `"infer"`: components and hooks by their
   names. `"annotation"` compiles only functions marked `"use memo"`; use
   it only to adopt the compiler gradually in a large old codebase.
3. Leave the other options at their defaults. A library that ships
   compiled code is a different setup (`target`, compiling libraries) and
   not the subject here.

## Libraries that break memoization

Some libraries return objects whose content changes while the identity
stays the same ("interior mutability"). Memoizing over them, by hand or
by the compiler, shows stale values. The React hooks lint rule
`incompatible-library` reports known cases, and
the compiler skips components that use them; Oxlint has the same rule
as `react/incompatible-library`, an error in the template. When choosing a library,
prefer one whose hooks return new values when data changes, as TanStack
Query does with structural sharing.
