/**
 * Template: the query behind SubjectScreen.tsx: one page of the resource with
 * what the server knows about the rest. Its key starts with the list keys of
 * subject-queries.ts, so a mutation that invalidates the lists reaches it.
 *
 * 1. The answer says what it covers: `total` is the number of all items that
 *    fit the filter, or null, and `failedParts` names the sources that did
 *    not answer. Without these two a screen cannot know that it is partial.
 * 2. The filter is stored with the answer. The rows of the last filter stay
 *    on the screen while the next ones load (`placeholderData`), and the
 *    words must describe the rows, not the search field.
 * 3. The rows of another user are never kept: `keepPreviousData` of the
 *    library would show them until the answer for the new user is here.
 *    Nor is an answer without rows: the next filter is then a first load, and
 *    the screen says that it loads.
 *
 * SUBJECT: the URL, the item and the names of the parts. A server that always
 * sends everything sends `total` as the number of items.
 * Reading: references/react/screen-states.md
 * Checked against @tanstack/react-query 5.108.10 and Zod 4.6.7.
 */

import { queryOptions } from "@tanstack/react-query";
import { z } from "zod";

import { fetchJson } from "./fetch-json.ts";
import type { Answer } from "./screen-state.ts";
import { Subject, subjectKeys } from "./subject-queries.ts";

// SUBJECT -------------------------------------------------------------------

const PAGE_URL = "/api/subject-page";

const SubjectPage = z.object({
  items: z.array(Subject),
  total: z.int().nonnegative().nullable(),
  failedParts: z.array(z.string().min(1)),
});

// ----------------------------------------------------------------------------

export function subjectPageOptions(userId: string, filter: string | null) {
  const lists = subjectKeys.lists(userId);
  return queryOptions({
    queryKey: [...lists, "page", { filter }] as const,
    queryFn: async ({ signal }): Promise<Answer<Subject>> => {
      const search = new URLSearchParams(filter === null ? {} : { filter }).toString();
      const page = await fetchJson(`${PAGE_URL}?${search}`, SubjectPage, { signal });
      return { ...page, filter };
    },
    placeholderData: (previous, query) => {
      const sameUser = lists.every((part, index) => query?.queryKey[index] === part);
      const hasRows = previous !== undefined && previous.items.length > 0;
      return sameUser && hasRows ? previous : undefined;
    },
  });
}
