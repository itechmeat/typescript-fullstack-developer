# State: what to store, where it lives, how it changes

Read this when adding state to a component, when two components must
agree on a value, when choosing between `useState`, `useReducer` and
context, or when a value is "out of sync". Checked against React 19.3.1.

## Contents

- Where a value lives
- Store the minimum
- Copies of props
- Updating state
- Reducers
- Context and its cost
- External stores

## Where a value lives

Decide the home of every value before writing the component. One home per
value; every other place reads it from there.

| The value | Home | Why |
| --- | --- | --- |
| Data whose truth is on the server (lists, records, the current user) | The query cache, see [data-fetching.md](data-fetching.md) | Caching, refetching and invalidation are already solved there |
| What the URL must reproduce (filter, page, selected tab, open record) | The URL search params, through the router | Reload, back button and shared links keep working |
| What the user types before submitting | The form fields (uncontrolled), see [events-and-forms.md](events-and-forms.md) | No state, no re-render per key press |
| UI state of one component (open, hover, draft) | `useState` in that component | The smallest scope that works |
| UI state two siblings need | `useState` in their closest common parent, passed down | "Lifting state up" |
| UI state many distant components read, changing rarely (theme, locale, session) | Context | Avoids passing through layers that do not use it |
| State of a non-React source (a browser API, a socket, a store) | `useSyncExternalStore` | Consistent reads during concurrent rendering |

Copying server data into `useState` or a context makes a second truth
that the cache refetches past. Read it from the query where it is needed;
the cache deduplicates the requests.

## Store the minimum

1. **Compute what can be computed.** A full name from first and last, a
   filtered list from items and a filter, a count from a list, a flag
   from a status. Computing during render is always in sync; with the
   compiler on it is memoized. An effect that sets derived state renders
   twice, shows a stale value for one frame and is reported by Oxlint's
   `react/no-deriving-state-in-effects` and `react/set-state-in-effect`.
2. **Store ids, not copies.** `selectedId`, not `selectedItem`. A copy
   goes stale when the item is edited; an id is looked up during render.
   `templates/react/subject-reducer.ts` shows it with a test.
3. **No contradictory pairs.** `isLoading` and `isError` as two booleans
   allow both true. Use one status union: `"idle" | "pending" | "failed"
   | "done"`, or let the query hold it.
4. **No deeply nested state.** Normalise to a map by id when items are
   updated individually; nested updates need copies at every level.
5. **A value that does not affect output is not state.** A timer id, the
   previous value for a comparison in a handler, an instance of a
   non-React object: a ref (see [refs-and-dom.md](refs-and-dom.md)).

## Copies of props

`useState(props.value)` reads the prop once, on mount. Later changes of
the prop are ignored, and the screen shows the old value.

1. If the component does not change the value, read the prop directly.
2. If it edits a draft of it, name the prop `initialValue` so the caller
   knows changes are ignored, and reset the draft with a key from the
   parent: `<Editor key={record.id} initialValue={record.text} />`.
3. If one piece of state must follow one prop change, adjust it during
   render, guarded by the previous prop kept in state. This is rare;
   a key is the default.

## Updating state

1. **State is a snapshot.** After `setCount(count + 1)` the variable
   `count` in the running handler still has the old value. Three calls of
   `setCount(count + 1)` add one. When the next value depends on the
   previous, pass an updater: `setCount((c) => c + 1)`.
2. **Replace, never mutate.** Objects and arrays in state are new values:
   `{ ...draft, name }`, `items.filter(...)`, `items.toSorted(...)`. A
   mutated object has the same identity, so React and the compiler see no
   change and skip the render.
3. **Updates are batched.** Several `set` calls in one event make one
   render. Do not use `flushSync` to "see" the new value; compute it.
4. **Expensive initial values** take a function: `useState(() =>
   parse(stored))`, so the computation runs once, not on every render.
5. **One event, all its updates.** When a click changes three values,
   change them in the handler, not in a chain of effects.

## Reducers

Move to `useReducer` when one event changes several fields, when the next
state depends on the previous in more than one way, or when the logic
deserves tests without rendering. A single toggle stays `useState`.

1. Actions are a closed union named after what happened (`"removed"`,
   `"renamed"`), not after a setter (`"setItems"`). A `never` check in
   the `default` branch makes a new action without a case a compile
   error.
2. The reducer is pure. React may call it twice in development.
3. In `@types/react` 19, do not pass type arguments to `useReducer`;
   type the reducer's parameters and let the call infer. The old
   `useReducer<Reducer<S, A>>` form no longer compiles.
4. Test the reducer as a function; see
   `templates/react/subject-reducer.test.ts`.

## Context and its cost

Context passes a value to every component below the provider without
props. The cost: every component that reads the context re-renders when
the provider's `value` changes by `Object.is`, and `memo` does not stop
it.

1. **Try props and composition first.** Passing a prop through two
   layers is not a problem. Passing `children` instead of data often
   removes the layers.
2. **Put rarely changing values in context:** theme, locale, the current
   session, a service object. Not the text of an input, a scroll
   position or a list that changes every second.
3. **Split by rate of change.** One context for the value and one for
   the functions that change it, or one per concern. A consumer of the
   dispatch function then never re-renders on a value change.
4. **Provide as low as possible.** A context for one dialog goes around
   that dialog, not around the app.
5. **Default `null` and a hook that throws** a message naming the missing
   provider, as in [components.md](components.md). Read with `use(Ctx)`,
   which also works in a condition; `useContext` is the same at the top
   level.
6. **Reducer plus context** is the default for state shared by a
   feature: state in one context, `dispatch` in another. Reach for a
   store library only when a measured profile shows context re-renders
   cost time and splitting did not help.

## External stores

To read a value that changes outside React (a browser API such as
`navigator.onLine` or `matchMedia`, a non-React store), use
`useSyncExternalStore(subscribe, getSnapshot)`, not an effect that copies
the value into state.

1. `subscribe` is defined outside the component, or it is a new function
   each render and React resubscribes every time.
2. `getSnapshot` returns the same value while the store has not changed.
   Returning a new object each call loops forever.
3. Since 19.3 it no longer misses changes made while an `Activity` tree
   was hidden (a fixed bug; older 19.x versions miss them).
4. A store of your own calls its subscribers after every change, also after the one to
   "pending" and to "failed". A state nobody is told about is not on the screen.
