# Controlled and uncontrolled use, change events and actions

Read this when a component's open state, value or checked state must be
read or set from outside, when a change must be refused or delayed, or
when an effect seems needed to react to a Base UI component. Checked
against `@base-ui/react` 1.10.0. Where state lives in general is the
topic `react`.

## Contents

- Uncontrolled first
- Controlled
- Change events and their details
- Refusing a change with `cancel`
- Letting a key through with `allowPropagation`
- Doing something when the change is over
- Imperative actions
- Opening from elsewhere: handles and detached triggers
- Mistakes

## Uncontrolled first

Every Base UI component keeps its own state unless told otherwise:
`defaultOpen`, `defaultValue`, `defaultChecked` set the start.

```tsx
<Dialog>
  <DialogTrigger render={<Button />}>Open</DialogTrigger>
  <DialogContent>...</DialogContent>
</Dialog>
```

Uncontrolled is the default because nothing outside needs the state; a
controlled copy is one more render path that can drift from what the user
sees.

## Controlled

Pass the state and its setter when code outside the component reads or
sets it: open a dialog after a request, show a select's value elsewhere,
reset a form.

```tsx
const [open, setOpen] = useState(false);
<Dialog open={open} onOpenChange={setOpen}>...</Dialog>
```

1. **Both props or neither.** `open` without `onOpenChange` freezes the
   component: Base UI asks to close, nobody applies it (checked: a dialog
   with only `open` stays open after Escape).
2. **The setter accepts the first argument as it is.** `onOpenChange`
   and `onValueChange` pass the new value first and the details second,
   so `onOpenChange={setOpen}` works.
3. **Do not switch between modes.** A component that gets `value` on one
   render and `undefined` on the next changes from controlled to
   uncontrolled. For "no value" in a select pass `null`.

## Change events and their details

Change handlers are Base UI events, not DOM events: `onOpenChange(open,
details)`, `onValueChange(value, details)`, `onCheckedChange`,
`onPressedChange`. `details` carries:

| Field | Meaning |
| --- | --- |
| `reason` | Why: `"trigger-press"`, `"outside-press"`, `"escape-key"`, `"close-press"`, `"focus-out"`, `"imperative-action"`, ... |
| `event` | The DOM event that caused it |
| `cancel()`, `isCanceled` | Refuse the change |
| `allowPropagation()`, `isPropagationAllowed` | Let the DOM event continue |
| `trigger` | The trigger element, when the popup has one |
| `preventUnmountOnClose()` | Keep the popup mounted after close (animation.md) |

The reasons are a closed union per component (`Dialog.Root.ChangeEventReason`),
so a typo in `details.reason === "outside-click"` is a type error
(typing.md). React to the change in the handler, not in an effect that
watches `open`: the handler knows the reason, the effect does not.

## Refusing a change with `cancel`

```tsx
<Dialog
  open={open}
  onOpenChange={(next, details) => {
    if (!next && details.reason === "outside-press" && hasUnsavedText) {
      details.cancel();
      return;
    }
    setOpen(next);
  }}
>
```

1. **`cancel()` is the way to decline, controlled or not.** On an
   uncontrolled component it stops the internal update. On a controlled
   one, ignoring a request is not enough: the request stays pending until
   `open` changes, so a later close would still be reported against it.
   `templates/shadcn-base-ui/dialog/Dialog.browser.test.tsx` checks that an
   outside press is refused and the close button still closes.
2. **`cancel()` works only synchronously.** After an `await` it has no
   effect; decide before awaiting, or keep `open` controlled and set it
   when the work is done.

## Letting a key through with `allowPropagation`

Escape closes the topmost popup and stops there, so a dialog inside a
popover does not close both. Call `details.allowPropagation()` for
`reason === "escape-key"` only when an outer handler must also see the key.

## Doing something when the change is over

`onOpenChangeComplete(open)` fires after the open or close transition has
finished (for a close: after the exit animation, when the popup unmounts).
Use it to restore something that must wait for the popup to be gone,
instead of a timer that guesses the duration.

## Imperative actions

Popups take `actionsRef`; `Form` takes one with `validate(fieldName?)`;
`Field.Root` has its own.

```tsx
const actions = useRef<Dialog.Root.Actions | null>(null);
// actions.current?.close(); actions.current?.unmount();
```

Use an action when the trigger of the change is not a user event the
component sees (a timer, a message from the server). For everything else,
a controlled prop is clearer.

## Opening from elsewhere: handles and detached triggers

`Dialog.createHandle()` (also on Alert Dialog, Drawer, Popover, Menu,
Tooltip and Preview Card in 1.10.0) links triggers that
are not children of the root: pass `handle` to the root and to each
trigger, and an optional `payload` from the trigger that the root's
function child receives. This replaces lifting `open` into context only so
that a button elsewhere can open a dialog. The component page shows the
pattern under "Detached triggers"; read it in the installed docs before use.

## Mistakes

| Mistake | What happens | Instead |
| --- | --- | --- |
| `useEffect(() => { if (!open) reset(); }, [open])` | Runs one render late and on mount | Reset in `onOpenChange`, or in `onOpenChangeComplete` after the exit |
| Ignoring a request in a controlled handler | The request stays pending | `details.cancel()` |
| `await save(); details.cancel()` | Has no effect after an await | Decide first, or control `open` |
| `value={selected ?? undefined}` | Switches to uncontrolled | `value={selected}` with `null` for none |
| A timer equal to the CSS duration before unmounting | Breaks when the duration token changes | `onOpenChangeComplete` |
