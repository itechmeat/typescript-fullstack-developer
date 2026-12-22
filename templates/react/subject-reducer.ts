/**
 * Template: state with several transitions as a reducer. Use it when one
 * event changes several fields, or when the next state depends on the
 * previous one in more than one way. A single value stays `useState`.
 *
 * The rules this file follows:
 * 1. State holds only what cannot be computed. `selected` is an id, not a
 *    copy of the item, so an edit of the item is never shown stale.
 * 2. Actions are a closed union named after what happened ("removed"), not
 *    after the setter they call. The `never` check makes a new action
 *    without a case a compile error.
 * 3. The reducer is pure: no fetch, no Date.now, no mutation of the old
 *    state. React may call it twice in development, and the tests call it
 *    with no React at all.
 *
 * Use it in a component: `const [state, dispatch] = useReducer(subjectReducer, initialSubjectState);`
 * SUBJECT: the state and actions. Reading: references/react/state.md
 */

export interface SubjectItem {
  readonly id: string;
  readonly name: string;
}

// SUBJECT -------------------------------------------------------------------

export interface SubjectState {
  readonly items: readonly SubjectItem[];
  readonly selectedId: string | null;
}

export type SubjectAction =
  | { readonly type: "added"; readonly item: SubjectItem }
  | { readonly type: "renamed"; readonly id: string; readonly name: string }
  | { readonly type: "removed"; readonly id: string }
  | { readonly type: "selected"; readonly id: string | null };

export const initialSubjectState: SubjectState = { items: [], selectedId: null };

export function subjectReducer(state: SubjectState, action: SubjectAction): SubjectState {
  switch (action.type) {
    case "added":
      if (state.items.some((item) => item.id === action.item.id)) return state;
      return { ...state, items: [...state.items, action.item] };
    case "renamed":
      return {
        ...state,
        items: state.items.map((item) =>
          item.id === action.id ? { ...item, name: action.name } : item,
        ),
      };
    case "removed":
      return {
        items: state.items.filter((item) => item.id !== action.id),
        selectedId: state.selectedId === action.id ? null : state.selectedId,
      };
    case "selected":
      return { ...state, selectedId: action.id };
    default: {
      const unhandled: never = action;
      throw new Error(`Unhandled action ${JSON.stringify(unhandled)}`);
    }
  }
}

/** Derived during render, never stored: the item the id points at, if it still exists. */
export function selectedSubject(state: SubjectState): SubjectItem | undefined {
  return state.items.find((item) => item.id === state.selectedId);
}
