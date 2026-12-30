# Effects: when to write one and how

Read this before writing `useEffect`, when an effect runs too often or
loops, when a request is sent twice, or when reviewing a component with
effects. Checked against React 19.3.1 and Oxlint 1.100.0.

## Contents

- The test before every effect
- Replacements for effects that should not exist
- Writing an effect that should exist
- Dependencies
- Effect events
- Custom hooks
- Layout and insertion effects

## The test before every effect

An effect runs after commit to keep a component in sync with a system
React does not control. Ask why the code runs:

1. **Because the user did something** (clicked, submitted, typed): it
   belongs in the event handler. Not an effect.
2. **Because a value can be computed from props or state:** compute it
   during render. Not an effect.
3. **Because the component is on screen and must stay connected to
   something outside React** (a socket, a subscription, a timer, a
   non-React widget, a browser API, document title): an effect, with a
   cleanup.

Server data is case 3 in theory and a query in practice: see
[data-fetching.md](data-fetching.md).

## Replacements for effects that should not exist

| Effect written | What it causes | Write instead |
| --- | --- | --- |
| `useEffect(() => setFull(first + " " + last), [first, last])` | A second render with a stale value first | `const full = first + " " + last` |
| `useEffect(() => setVisible(filter(items, q)), [items, q])` | Same, plus a copy to keep in sync | Compute in render; the compiler memoizes it |
| `useEffect(() => setDraft(""), [userId])` to reset on prop change | Stale draft for one render, missed when parent reuses the component | `<Editor key={userId} />` |
| `useEffect(() => { if (saved) toast() }, [saved])` | Runs again on remount and in StrictMode; a second save while `saved` is true shows nothing | Call `toast()` in the handler that saved |
| `useEffect(() => { post(form) }, [submitted])` | Request driven by a flag instead of the event | Send in the submit handler or form action |
| `useEffect(() => onChange(value), [value])` to notify the parent | The parent renders a frame late; loops if it sets state back | Call `onChange` in the same handler that changes `value`, or lift the state |
| `useEffect(() => setA(...)); useEffect(() => setB(...), [a])` chain | One render per link; hard to follow | Compute all next values in one handler or reducer |
| `useEffect(() => { setOnline(navigator.onLine); addEventListener(...) })` | Tearing and extra renders | `useSyncExternalStore`, see [state.md](state.md) |
| `useEffect(() => { init() }, [])` for app-wide setup | Runs twice in development, once per mount | Module-level code in the entry, guarded if needed |

Oxlint reports the first rows as `react/set-state-in-effect` and
`react/no-deriving-state-in-effects` (checked on a probe file). A
reported line is fixed by removing the effect, not by silencing the rule.

## Writing an effect that should exist

```tsx
useEffect(() => {
  const connection = createConnection(roomId);
  connection.connect();
  return () => connection.disconnect();
}, [roomId]);
```

1. **Every effect that starts something stops it.** The cleanup undoes
   the setup: unsubscribe, clear the timer, abort the request, destroy
   the widget. StrictMode runs setup, cleanup, setup in development to
   show a missing cleanup.
2. **One effect per concern.** A connection and an analytics event are
   two effects with their own dependencies.
3. **Ignore stale async results.** An async step inside an effect checks
   a flag set by the cleanup before it sets state; `signal.aborted` serves.
   Passing the signal alone is not enough: work after the last step that
   listens to it goes on, and a slow first answer overwrites a fast second one.

   ```tsx
   useEffect(() => {
     const controller = new AbortController();
     const ifCurrent = <T,>(set: (value: T) => void) => (value: T) => {
       if (!controller.signal.aborted) set(value);
     };
     loadPreview(url, controller.signal).then(ifCurrent(setPreview), ifCurrent(setFailure));
     return () => controller.abort();
   }, [url]);
   ```

4. **An effect is not a constructor.** Code that must run once for the
   whole app goes into the entry module, not into an effect with `[]`.

## Dependencies

1. **The dependency list is not chosen; it is read off the code.** Every
   reactive value the effect uses (props, state, values computed from
   them, functions defined in the component) is listed. Oxlint's
   `react/exhaustive-deps` is an error in the template config.
2. **To run less often, change the code, not the list.** Move an object
   or function the effect uses inside the effect; read only the primitive
   fields it needs (`options.roomId`, not `options`); use an updater
   function instead of reading the state; move non-reactive reads into an
   effect event.
3. **Never suppress `exhaustive-deps`.** A missing dependency is a stale
   closure: the effect keeps using the value of an old render.
4. **An object or array created in render as a dependency** changes every
   render and reruns the effect every time. With the compiler on such
   values are memoized; without it, or across a compiler skip, this is the
   one place where `useMemo` is still the right tool (see
   [compiler.md](compiler.md)).

## Effect events

`useEffectEvent` is stable since React 19.2. It wraps logic that an
effect calls but that must not make the effect re-synchronize, such as
reading the current theme when a connection opens.

```tsx
const onConnected = useEffectEvent(() => showNotification("Connected", theme));

useEffect(() => {
  const connection = createConnection(roomId);
  connection.on("connected", onConnected);
  connection.connect();
  return () => connection.disconnect();
}, [roomId]);
```

1. Call an effect event only from inside effects or other effect events
   of the same component. Do not call it during render, do not pass it to
   another component or hook, do not list it as a dependency: its identity
   changes on every render on purpose.
2. It is not a way to drop dependencies. Use it only for code that is an
   event fired from the effect; the docs say that hiding dependencies with
   it hides bugs.

## Custom hooks

1. Extract an effect with its state into a hook named for its purpose
   (`useOnlineStatus`, `useChatRoom`), so components read like a
   description and the effect is written once.
2. A hook shares logic, not state: two components calling it get two
   independent copies.
3. A hook that only wraps `useEffect` with no purpose of its own
   (`useMount`, `useUpdateEffect`) hides the dependencies. Do not write
   one.
4. A hook name starts with `use` only when it calls a hook.

## Layout and insertion effects

1. `useLayoutEffect` runs before the browser paints and blocks it. Use it
   only to measure layout and set state that must apply before the first
   paint (a tooltip position). Everything else is `useEffect`.
2. `useInsertionEffect` is for CSS-in-JS libraries that inject style
   tags. Application code does not use it.
