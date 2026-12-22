/**
 * Template: joins the class of a wrapper's CSS Module with the `className`
 * a caller passes to a Base UI part.
 *
 * A Base UI part accepts `className` as a string or as a function of the
 * part's state. A wrapper that writes `${styles.root} ${className}` turns a
 * caller's function into the text "() => ..." and the caller's class is lost
 * without an error. `withClass` keeps the function form a function.
 *
 * `mergeClassNames` from `@base-ui/react/merge-props` takes strings only, so
 * it cannot replace this helper.
 *
 * Reading: references/shadcn-base-ui/component-anatomy.md
 * Checked against @base-ui/react 1.10.0 and TypeScript 7.1.2.
 */

/** The `className` prop of a Base UI part whose state is `State`. */
export type ClassNameProp<State> = string | ((state: State) => string | undefined) | undefined;

function join(own: string | undefined, theirs: string | undefined): string | undefined {
  const joined = [own, theirs].filter((part) => part !== undefined && part !== "").join(" ");
  return joined === "" ? undefined : joined;
}

/**
 * The wrapper's own class first, then the caller's. A caller's function is
 * called with the part's state on every render, as Base UI would call it.
 * On a plain element (`div`, `p`) both sides are strings and so is the result.
 */
export function withClass(own: string | undefined, theirs: string | undefined): string | undefined;
export function withClass<State>(
  own: string | undefined,
  theirs: ClassNameProp<State>,
): ClassNameProp<State>;
export function withClass<State>(
  own: string | undefined,
  theirs: ClassNameProp<State>,
): ClassNameProp<State> {
  if (typeof theirs === "function") {
    return (state: State) => join(own, theirs(state));
  }
  return join(own, theirs);
}
