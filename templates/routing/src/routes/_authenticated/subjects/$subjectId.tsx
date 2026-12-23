/**
 * Template: the page of one record, named by a path param.
 *
 * A 404 of the API becomes `notFound()`: the address names nothing, which is
 * not a failure to retry. Every other error goes to the error component.
 *
 * The title follows the record. `head` runs only with the loader, so when the
 * open record changes in the query cache, the page asks for one more run.
 *
 * SUBJECT: the resource. Reading: references/routing/path-params.md,
 * references/routing/pending-errors-not-found.md
 */

import { useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute, Link, notFound, useRouter } from "@tanstack/react-router";
import { useEffect } from "react";

import { HttpError } from "#app/fetch-json.ts";
import { subjectOptions } from "#app/subject-queries.ts";

export const Route = createFileRoute("/_authenticated/subjects/$subjectId")({
  loader: async ({ context, params }) => {
    try {
      const subject = await context.queryClient.query(
        subjectOptions(context.user.id, params.subjectId),
      );
      // Only what `head` needs. The record itself stays in the query cache.
      return { title: subject.name };
    } catch (error) {
      if (error instanceof HttpError && error.status === 404) throw notFound();
      throw error;
    }
  },
  head: ({ loaderData }) => ({
    meta: [{ title: `${loaderData?.title ?? "Subject"} - Subjects app` }],
  }),
  // The title belongs to the user: the router must not keep it after the page is left.
  gcTime: 0,
  preloadGcTime: 0,
  notFoundComponent: SubjectNotFound,
  component: SubjectPage,
});

function SubjectPage() {
  const { subjectId } = Route.useParams();
  const { user } = Route.useRouteContext();
  const { data: subject } = useSuspenseQuery(subjectOptions(user.id, subjectId));
  const { title } = Route.useLoaderData();
  const router = useRouter();
  useEffect(() => {
    if (title === subject.name) return;
    void router.invalidate({ filter: ({ routeId }) => routeId === Route.id });
  }, [router, subject.name, title]);
  return (
    <>
      <h1 tabIndex={-1}>{subject.name}</h1>
      <p>
        <Link to="/subjects">All subjects</Link>
      </p>
    </>
  );
}

function SubjectNotFound() {
  return (
    <>
      <h1 tabIndex={-1}>Subject not found</h1>
      <p>
        <Link to="/subjects">All subjects</Link>
      </p>
    </>
  );
}
