import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useId, useRef } from "react";

import type { Project } from "../../shared/types.ts";
import { api } from "../api.ts";
import { Button } from "./button.tsx";

export function DeleteProject({ project }: { project: Project }) {
  const client = useQueryClient();
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const remove = useMutation({
    mutationFn: () => api.deleteProject(project.id),
    onSuccess: () => client.invalidateQueries({ queryKey: ["projects"] }),
  });
  return (
    <>
      <Button
        aria-label={`Delete ${project.name}`}
        onClick={() => {
          remove.reset();
          dialog.current?.showModal();
        }}
      >
        Delete
      </Button>
      <dialog ref={dialog} aria-labelledby={title}>
        <h2 id={title}>Delete {project.name}?</h2>
        <p>All tasks of the project are deleted with it.</p>
        {remove.isError && <p role="alert">The project could not be deleted.</p>}
        <Button onClick={() => dialog.current?.close()}>Cancel</Button>
        <Button disabled={remove.isPending} onClick={() => remove.mutate()}>
          Delete the project
        </Button>
      </dialog>
    </>
  );
}
