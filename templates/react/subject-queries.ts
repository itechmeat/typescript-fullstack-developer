/**
 * Template: the queries and mutations of one resource. Components import
 * the options and hooks from here; none of them builds a key or calls
 * `fetch` itself.
 *
 * The rules this file follows:
 * 1. Keys come from one factory, from general to specific. Invalidating
 *    `subjectKeys.all` reaches every list and every detail of the resource.
 * 2. Every input of `queryFn` is part of the key. A filter that is missing
 *    from the key serves the cached answer of another filter.
 * 3. `queryOptions` keeps the key and the function together, and types
 *    `getQueryData` and `setQueryData` from the same object.
 * 4. The answers belong to the signed-in user, so every key and every option
 *    takes the id of the user (private-queries.ts). For a resource that is
 *    the same for everybody, drop that parameter.
 * 5. A mutation invalidates what it changed and returns that promise, so the
 *    mutation stays pending until the refetch has ended. That is not proof
 *    of a fresh list: a refetch that fails does not reject here, and the
 *    list keeps its old data with an error on it. A failed mutation asks for
 *    the lists again too: the server may have saved before the answer was lost.
 *
 * SUBJECT: the resource (schema, URLs, keys). Reading: references/react/data-fetching.md
 * Checked against @tanstack/react-query 5.108.10 and Zod 4.6.7.
 */

import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";

import { fetchJson } from "./fetch-json.ts";
import { privateKey } from "./private-queries.ts";

// SUBJECT -------------------------------------------------------------------

export const Subject = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
});
export type Subject = z.output<typeof Subject>;

export const NewSubject = z.object({
  name: z.string().trim().min(1, "Enter a name").max(80, "Use at most 80 characters"),
});
export type NewSubject = z.output<typeof NewSubject>;

const BASE_URL = "/api/subjects";

export const subjectKeys = {
  all: (userId: string) => privateKey(userId, "subjects"),
  lists: (userId: string) => [...subjectKeys.all(userId), "list"] as const,
  list: (userId: string, filter: string) => [...subjectKeys.lists(userId), { filter }] as const,
  detail: (userId: string, id: string) => [...subjectKeys.all(userId), "detail", id] as const,
};

// ----------------------------------------------------------------------------

// Built once: a schema built inside queryFn would be rebuilt on every fetch.
const SubjectList = z.array(Subject);

export function subjectListOptions(userId: string, filter: string) {
  return queryOptions({
    queryKey: subjectKeys.list(userId, filter),
    queryFn: ({ signal }) =>
      fetchJson(`${BASE_URL}?${new URLSearchParams({ filter }).toString()}`, SubjectList, {
        signal,
      }),
  });
}

export function subjectOptions(userId: string, id: string) {
  return queryOptions({
    queryKey: subjectKeys.detail(userId, id),
    queryFn: ({ signal }) =>
      fetchJson(`${BASE_URL}/${encodeURIComponent(id)}`, Subject, { signal }),
  });
}

export function useCreateSubject(userId: string) {
  const queryClient = useQueryClient();
  const refreshLists = async () => {
    const lists = { queryKey: subjectKeys.lists(userId) };
    // A list that is still loading for the first time is not asked again by
    // invalidateQueries, and its answer can be older than this write.
    await queryClient.cancelQueries(lists);
    await queryClient.invalidateQueries(lists);
  };
  return useMutation({
    mutationFn: (input: NewSubject) =>
      fetchJson(BASE_URL, Subject, { method: "POST", body: input }),
    onSuccess: async (created) => {
      queryClient.setQueryData(subjectOptions(userId, created.id).queryKey, created);
      await refreshLists();
    },
    onError: () => {
      void refreshLists();
    },
  });
}
