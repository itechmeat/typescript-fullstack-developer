import { useIsMutating, useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import type { Project } from "../../shared/types.ts";
import { api } from "../api.ts";
import { Button } from "./button.tsx";

export function StarButton({ project }: { project: Project }) {
  const client = useQueryClient();
  const mutationKey = ["star", project.id];
  const running = useIsMutating({ mutationKey });
  const [wanted, setWanted] = useState(project.starred);
  const star = useMutation({
    mutationKey,
    // One request after the other, so that the last click is also the last one on the server.
    scope: { id: `star-${project.id}` },
    mutationFn: (starred: boolean) => api.starProject(project.id, starred),
    onSettled: () => client.invalidateQueries({ queryKey: ["projects"] }),
  });
  const shown = running > 0 ? wanted : project.starred;
  return (
    <>
      <Button
        aria-pressed={shown}
        aria-label={`Star ${project.name}`}
        onClick={() => {
          setWanted(!shown);
          star.mutate(!shown);
        }}
      >
        {shown ? "★" : "☆"}
      </Button>
      {star.isError && <span role="alert">The star was not saved</span>}
    </>
  );
}
