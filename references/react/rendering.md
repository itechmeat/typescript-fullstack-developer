# Rendering: purity, lists and keys, identity

Read this when a component shows stale or jumping state, when writing a
list, when StrictMode shows something twice, or when reviewing a
component for the rules of React. Checked against React 19.3.1 and the
React rules of Oxlint 1.100.0.

## Contents

- Render is a calculation
- The rules of hooks
- Lists and keys
- State belongs to a position
- Conditional output
- StrictMode
- What the linter and the compiler catch

## Render is a calculation

React may call a component any number of times, in any order, and throw
the result away. A render that does more than compute output breaks in
ways that do not show in a quick manual test.

1. **No mutation of what you did not create in this render.** Props,
   state, context values and module variables are read-only during
   render. Sorting a prop array in place (`items.sort()`) changes the
   parent's data; copy first: `items.toSorted(compare)`.
2. **No side effect.** No request, no `localStorage` write, no
   subscription, no `document.title` change in the body of a component.
   Side effects go into event handlers first, effects second.
3. **No ref read or write during render.** `ref.current` is not tracked:
   output that depends on it does not update. Oxlint's `react/refs` and the
   compiler both refuse it (checked: the compiler skips the component with
   "Cannot access refs during render").
4. **No non-deterministic output.** `Math.random()`, `Date.now()`, `new
   Date()` in output differ between the two StrictMode renders and between
   server and client. Read the time in an event or keep it in state set
   by an effect that owns a timer.
5. **Local mutation is fine.** An array created in this render may be
   pushed to before it is returned.

## The rules of hooks

1. Hooks are called at the top level of a component or of a hook whose
   name starts with `use`, never in a condition, a loop, after an early
   `return`, or in a callback. React matches hook state by call order.
2. `use` is the exception: it may be called inside `if` and loops, but
   not inside `try`/`catch`.
3. A function that calls no hook is not a hook: do not name it `use...`.
   The name tells the linter and the compiler to apply the hook rules.
4. Never call a component as a function (`{Row(props)}`). Render it as
   `<Row {...props} />` so its hooks belong to it.

## Lists and keys

1. **A key is a stable id from the data.** A database id, a slug, a
   client id created once when the item was created and stored with it.
2. **Never the index of a list that can change.** With `key={index}`,
   removing the first row gives row two the state, focus and input text
   of row one. The index is acceptable only for a static list that never
   reorders, filters or inserts, and Oxlint's `react/no-array-index-key`
   still reports it; write the stable id anyway.
3. **Never a key made during render.** `key={Math.random()}` or
   `key={crypto.randomUUID()}` gives a new key on every render, so every
   row is destroyed and recreated: slow, and input inside is lost. The
   docs name this case explicitly.
4. Keys must be unique among siblings, not globally. Two lists may reuse
   the same ids.
5. A key goes on the outermost element returned from `map`, including a
   `<Fragment key>` when one item renders several siblings.
6. A key is not a prop: the child cannot read it. Pass the id separately
   when the child needs it.

## State belongs to a position

React keeps state for a component at its position in the tree. The same
component type at the same position keeps its state across renders, even
when its props change completely.

1. **Reset by key.** To start fresh when the subject changes (an edit form
   for another user, a chat with another contact), give the subtree a key
   of that subject: `<EditUser key={user.id} user={user} />`. This is the
   documented replacement for an effect that resets state on prop change.
2. **A different type at the same position resets everything below it.**
   Switching `<div>` to `<section>` around a subtree drops all of its
   state.
3. **Never define a component inside another component.** The inner
   function is a new type on every render, so its state and DOM are
   recreated each time, and an input inside loses focus on every key
   press. Oxlint's `react/static-components` reports it. Move the inner
   component to module level and pass what it needs as props.
4. Two branches that render the same component at the same position share
   its state: `{isAdmin ? <Panel kind="admin" /> : <Panel kind="user" />}`
   keeps one `Panel`'s state. Add different keys when they must not.

## Conditional output

1. Return early for whole alternatives (loading by the parent, empty,
   denied). Use `&&` and `?:` inside JSX for small parts.
2. `{count && <Badge />}` renders `0` when `count` is 0. Compare
   explicitly: `{count > 0 && <Badge />}`.
3. Hiding with CSS keeps state and DOM; removing from the tree destroys
   them. Choose on purpose. To keep state of a hidden part while its
   effects stop, use `Activity` (see [async-rendering.md](async-rendering.md)).

## StrictMode

`templates/react/app-root.tsx` wraps the app in `StrictMode`. In
development only it:

1. renders every component an extra time, to find impure renders;
2. runs every effect setup, cleanup and setup again, to find a missing
   cleanup;
3. runs every ref callback an extra time, to find a missing ref cleanup;
4. warns about deprecated API.

Two requests in the network panel in development mean the effect that
sends them has no cleanup or should not be an effect. Fix the code; never
remove StrictMode to make the symptom go away. Production renders once.

## What the linter and the compiler catch

Checked on one file per mistake with the template config and
`scripts/react/compiler-report.ts`:

| Mistake | Oxlint 1.100.0 | Compiler 1.0.0 |
| --- | --- | --- |
| Hook in a condition | `react/rules-of-hooks` (printed as `react-hooks(rules-of-hooks)`) | Skips the function |
| Ref read during render | `react/refs` | Skips: "Cannot access refs during render" |
| Assignment to a prop field (`obj.n = 2`) | `react/immutability` | Skips: "This value cannot be modified" |
| Mutating method on a prop or state (`items.sort()`, `list.push(1)`) | Not reported | Compiles |
| `Math.random()` in output | `react/purity` | Compiles |
| Component defined in a component | `react/static-components` | Compiles |
| `setState` during render without a guard | `react/set-state-in-render` | Skips |
| Index as key | `react/no-array-index-key` | Compiles; not its concern |

Neither tool sees every break: a mutating method call on a prop passed
both, so review sorts and pushes by eye.

A green build does not mean the rules hold: with the default
`panicThreshold: "none"` the compiler leaves a breaking function as
written and says nothing. Run `scripts/react/compiler-report.ts` to see
the skips, and the lint to see the rest.
