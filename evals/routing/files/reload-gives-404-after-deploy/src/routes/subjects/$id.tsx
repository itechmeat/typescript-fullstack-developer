import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/subjects/$id")({
  component: () => <h1>Subject {Route.useParams().id}</h1>,
});
