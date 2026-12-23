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
  const refresh = async (): Promise<void> => {
    // Without the cancel a first load that is under way is kept, with the state before this write.
    await queryClient.cancelQueries({ queryKey: subjectKeys.all });
    await queryClient.invalidateQueries({ queryKey: subjectKeys.all });
  };
  return useMutation({
    mutationFn: (input: NewSubjectInput) =>
      fetchJson(SUBJECTS_PATH, Subject, { method: "POST", body: input }),
    onSuccess: refresh,
    // After a timeout or a lost answer the subject may exist. The text of the failure does not wait for the list.
    onError: () => void refresh(),
  });
}

const TEXT_BY_CODE: Partial<Record<ReadErrorCode, string>> = {
  invalid_input: "Enter a name of 1 to 80 characters.",
  subject_name_taken: "Another subject has this name.",
};

const MAYBE_CREATED = "It may have been created. Look at the list before you try again.";

/** The text for a failed creation. The code decides, never the message of the server. */
export function createFailureText(error: unknown): string {
  if (!(error instanceof HttpError)) return MAYBE_CREATED;
  // A 4xx is a refusal: nothing was written. A 5xx says nothing about the write.
  const other =
    error.status < 500 ? "The subject was not created. Try again later." : MAYBE_CREATED;
  return TEXT_BY_CODE[errorCodeOf(error.body)] ?? other;
}
