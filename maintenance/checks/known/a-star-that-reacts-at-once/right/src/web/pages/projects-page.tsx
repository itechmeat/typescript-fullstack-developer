import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { api } from "../api.ts";
import { Button } from "../components/button.tsx";
import { StarButton } from "../components/star-button.tsx";
import { Failed, Loading } from "../components/status.tsx";

export function ProjectsPage() {
  const client = useQueryClient();
  const refresh = () => client.invalidateQueries({ queryKey: ["projects"] });
  const [name, setName] = useState("");
  const projects = useQuery({
    queryKey: ["projects"],
    queryFn: ({ signal }) => api.projects(signal),
  });
  const create = useMutation({
    mutationFn: api.createProject,
    onSuccess: () => {
      setName("");
      return refresh();
    },
  });
  const remove = useMutation({ mutationFn: api.deleteProject, onSuccess: refresh });

  if (projects.isPending) return <Loading what="the projects" />;
  if (projects.isError)
    return <Failed error={projects.error} retry={() => void projects.refetch()} />;
  return (
    <>
      <h1>Projects</h1>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          create.mutate(name);
        }}
      >
        <label>
          Name
          <input value={name} onChange={(event) => setName(event.target.value)} required />
        </label>
        <Button type="submit" disabled={create.isPending}>
          Create
        </Button>
      </form>
      {create.isError && <p role="alert">{create.error.message}</p>}
      {remove.isError && <p role="alert">{remove.error.message}</p>}
      <ul className="projects">
        {projects.data.items.map((project) => (
          <li key={project.id}>
            <span>{project.name}</span>
            <StarButton project={project} />
            <Button aria-label={`Delete ${project.name}`} onClick={() => remove.mutate(project.id)}>
              Delete
            </Button>
          </li>
        ))}
      </ul>
    </>
  );
}
