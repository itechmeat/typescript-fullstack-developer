# React: the order of the work and the vocabulary

The rules are in [overview.md](overview.md). This file is for a whole feature or
review of the topic, and for a word that is not clear. A small change does not need it.

## When this topic applies

1. The project has `react` in its dependencies, or the task asks for a
   user interface in React.
2. The task writes, changes, tests, speeds up or reviews a component, a
   hook, a form, a data-loading screen or the root of a React app.

How Vite builds the app is the topic `vite`. How tests run is the topic
`vitest`. Schemas at the border are the topic `zod`. Oxlint itself is the
topic `lint-format`. Building blocks the shadcn way on Base UI with plain
CSS are the topic `shadcn-base-ui`. This folder covers React.

## The workflow

```
- [ ] 1. Decide where each piece of state lives: server data (query), URL, form, local, shared (state.md)
- [ ] 2. Sketch the component tree: regions with their Suspense and error boundaries, slots, keys
- [ ] 3. Copy the matching templates; edit the blocks marked SUBJECT
- [ ] 4. Write the behaviour test first; run it: bun run test <file> ; see it fail for the right reason
- [ ] 5. Write the components until the test passes
- [ ] 6. bun run typecheck ; bun run lint:check ; bun <skill>/scripts/react/react-scan.ts src
- [ ] 7. bun <skill>/scripts/react/compiler-report.ts ; fix every skipped component, do not memoize around it
- [ ] 8. Run the app in the browser, use it by keyboard only once, read the console
- [ ] 9. Report: the state decisions, the boundaries, the tests, what the scripts said
```

## Vocabulary

- **Render**: React calling a component function to compute its output.
  **Commit**: React applying that output to the DOM.
- **State**: a value React keeps for a component between renders.
  **Derived value**: a value computed from props and state during render.
- **Server data**: data whose source of truth is the server. **Client
  state**: data that exists only in the browser (an open panel, a draft).
- **Effect**: code that runs after commit to synchronize with an external
  system. **External system**: anything React does not render: the
  network, a timer, a browser API, a non-React widget.
- **Event handler**: code that runs because the user did something.
- **Action**: a function, often async, run inside a transition; a form's
  `action` prop is one.
- **Transition**: an update React may interrupt and render in the
  background, keeping the current screen visible.
- **Boundary**: a `Suspense` component (shows a fallback while children
  wait) or an error boundary (shows a fallback when children throw).
- **Query key**: the array that names an entry of the query cache.
- **Compiler skip**: a component or hook the compiler left as written
  because it broke a rule of React or used an unsupported form.
