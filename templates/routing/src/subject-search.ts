/**
 * Template: the search params of one route as a schema. Place it at
 * `src/subject-search.ts`, next to the queries of the resource, not in the
 * route file: the schema is then tested without a router.
 *
 * What the schema decides, and why:
 * 1. Every field has a default, so a link may leave it out and the
 *    component never sees undefined.
 * 2. Every field falls back with `catch` instead of failing. The address
 *    bar is not a form: nobody can be shown a message next to `?page=abc`,
 *    and an old bookmark must still open the page.
 * 3. Free text is coerced. The router reads a search value as JSON first,
 *    so `?q=2024` arrives as the number 2024 and a plain `z.string()`
 *    refuses it. The type argument keeps the input typed for links.
 *
 * SUBJECT: the fields. Reading: references/routing/search-params.md
 * Checked against @tanstack/react-router 1.172.1 and Zod 4.6.7.
 */

import { z } from "zod";

// SUBJECT -------------------------------------------------------------------

const SORTS = ["name", "-name"] as const;

/** Written once: the schema fills these in, the route strips them from the address. */
export const SUBJECT_SEARCH_DEFAULTS = { q: "", sort: "name", page: 1 } as const;

/** The field on the page has the same limit: longer text falls back to no filter. */
export const SUBJECT_SEARCH_MAX = 80;

export const SubjectSearch = z.object({
  q: z.coerce
    .string<string>()
    .trim()
    .max(SUBJECT_SEARCH_MAX)
    .default(SUBJECT_SEARCH_DEFAULTS.q)
    .catch(SUBJECT_SEARCH_DEFAULTS.q),
  sort: z.enum(SORTS).default(SUBJECT_SEARCH_DEFAULTS.sort).catch(SUBJECT_SEARCH_DEFAULTS.sort),
  page: z
    .int()
    .positive()
    .default(SUBJECT_SEARCH_DEFAULTS.page)
    .catch(SUBJECT_SEARCH_DEFAULTS.page),
});
export type SubjectSearch = z.output<typeof SubjectSearch>;

export const SUBJECTS_PER_PAGE = 20;

// ----------------------------------------------------------------------------

/** The rows of one page. A page past the end shows the last one. */
export function pageOf<Item extends { readonly name: string }>(
  items: readonly Item[],
  { sort, page }: Pick<SubjectSearch, "sort" | "page">,
): { readonly rows: readonly Item[]; readonly page: number; readonly pages: number } {
  const direction = sort === "name" ? 1 : -1;
  const sorted = items.toSorted((a, b) => direction * a.name.localeCompare(b.name));
  const pages = Math.max(1, Math.ceil(sorted.length / SUBJECTS_PER_PAGE));
  const current = Math.min(page, pages);
  const start = (current - 1) * SUBJECTS_PER_PAGE;
  return { rows: sorted.slice(start, start + SUBJECTS_PER_PAGE), page: current, pages };
}
