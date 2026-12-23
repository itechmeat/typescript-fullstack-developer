# Mistakes agents make with Base UI components

Read this when reviewing a component, and when one looks right but does not
work.

## Mistakes agents make

| Mistake | Why it is wrong | File |
| --- | --- | --- |
| `shadcn add` into the project, files committed | Utility classes, `cn`, Radix leftovers enter the code | [setup.md](setup.md) |
| `<Trigger asChild>` | Radix API; Base UI passes it on and renders a button inside a button | [composition.md](composition.md) |
| `<Button render={<a href />} nativeButton={false}>` | The link is announced as a button | [composition.md](composition.md) |
| `.popup[data-state="open"]` | Base UI sets `data-open`; the rule never applies | [styling.md](styling.md) |
| `${styles.root} ${className}` in a wrapper | A caller's function `className` becomes text | [component-anatomy.md](component-anatomy.md) |
| Popup without `Portal` or `Positioner` | Without `Portal` Base UI throws at the first render, without `Positioner` when the popup opens; a test that never opens it passes | [overlays.md](overlays.md) |
| `z-index: 9999` on popups | Not needed with an isolated app root; fights other layers | [overlays.md](overlays.md) |
| Select without `items` | The trigger shows the raw value (`pear`), not the label | [popups.md](popups.md) |
| Tooltip as the only name of an icon button | Tooltips are not announced and do not open on touch | [accessibility.md](accessibility.md) |
| `useEffect` to keep a dialog open while saving | `cancel()` or a controlled `open` does it without a frame of drift | [state-and-events.md](state-and-events.md) |
| Keyframe animation for open and close | Jumps when closed halfway; transitions reverse | [animation.md](animation.md) |
| `match="customError"` to show server errors | It does not show `<Form errors>`; a `FieldError` without `match` does | [forms.md](forms.md) |
| Typing a `render` function's props as `Part.Props` | They are HTML props; the annotation does not compile | [typing.md](typing.md) |
