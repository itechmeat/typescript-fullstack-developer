/**
 * Template: the server state of one feature. Paths, schemas and error codes
 * come from the contract package; this file adds keys and invalidation.
 *
 * How to adapt: replace SUBJECT. The rules of keys and mutations:
 * references/react/data-fetching.md.
 */
import {
  errorCodeOf,
  Subject,
  SubjectList,
  SUBJECTS_PATH,
  type NewSubjectInput,
  type ReadErrorCode,
} from "@app/contract";
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";

import { fetchJson, HttpError } from "../../shared/fetch-json.ts";

// SUBJECT ----------------------------------------------------------------------

const subjectKeys = {
  all: ["subjects"] as const,
  list: () => [...subjectKeys.all, "list"] as const,
};

export function subjectListOptions() {
  return queryOptions({
    queryKey: subjectKeys.list(),
    queryFn: ({ signal }) => fetchJson(SUBJECTS_PATH, SubjectList, { signal }),
  });
}

export function useCreateSubject() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: NewSubjectInput) =>
      fetchJson(SUBJECTS_PATH, Subject, { method: "POST", body: input }),
    onSuccess: async () => {
      // Without the cancel a first load that is under way is kept, with the state before this write.
      await queryClient.cancelQueries({ queryKey: subjectKeys.all });
      await queryClient.invalidateQueries({ queryKey: subjectKeys.all });
    },
  });
}

const TEXT_BY_CODE: Partial<Record<ReadErrorCode, string>> = {
  invalid_input: "Enter a name of 1 to 80 characters.",
  subject_name_taken: "Another subject has this name.",
};

/** The text for a failed creation. The code decides, never the message of the server. */
export function createFailureText(error: unknown): string {
  const code = error instanceof HttpError ? errorCodeOf(error.body) : "unknown";
  return TEXT_BY_CODE[code] ?? "The subject was not created. Try again.";
}
