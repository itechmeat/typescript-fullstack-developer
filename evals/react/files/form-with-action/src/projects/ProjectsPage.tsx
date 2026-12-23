import { useQuery } from "@tanstack/react-query";

import { projectsQuery } from "./project-queries.ts";

export function ProjectsPage() {
  const { data, isPending, isError } = useQuery(projectsQuery);
  return (
    <main>
      <h1>Projects</h1>
      {isPending && <p>Loading</p>}
      {isError && <p role="alert">The projects could not be loaded.</p>}
      <ul>
        {data?.map((project) => (
          <li key={project.id}>{project.name}</li>
        ))}
      </ul>
    </main>
  );
}
