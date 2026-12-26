/**
 * Template: a list whose filter, order and page live in the address.
 *
 * The parts, in the order they run:
 * 1. `validateSearch` turns the address into typed values.
 * 2. `loaderDeps` names the values the request depends on. Only `q` goes to
 *    the server here; returning the whole `search` would run the loader for
 *    every page and every order.
 * 3. `loader` fills the query cache and returns nothing. A fresh answer in
 *    the cache opens the page at once; for a stale one the first navigation
 *    waits for the new answer.
 * 4. The component reads the cache with the same options.
 *
 * SUBJECT: the resource and its fields.
 * Reading: references/routing/search-params.md,
 * references/routing/loaders-and-query.md
 */

import { useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute, Link, stripSearchParams } from "@tanstack/react-router";
import { useEffect, useId, useRef } from "react";

import { subjectListOptions } from "#app/subject-queries.ts";
import {
  pageOf,
  SUBJECT_SEARCH_DEFAULTS,
  SUBJECT_SEARCH_MAX,
  SubjectSearch,
} from "#app/subject-search.ts";

export const Route = createFileRoute("/_authenticated/subjects/")({
  validateSearch: SubjectSearch,
  // A default is not written into the address: /subjects, not /subjects?q=&page=1.
  search: { middlewares: [stripSearchParams(SUBJECT_SEARCH_DEFAULTS)] },
  loaderDeps: ({ search: { q } }) => ({ q }),
  loader: async ({ context, deps }) => {
    await context.queryClient.query(subjectListOptions(context.user.id, deps.q));
  },
  head: () => ({ meta: [{ title: "Subjects - Subjects app" }] }),
  component: SubjectsPage,
});

function SubjectsPage() {
  const { q, sort, page } = Route.useSearch();
  const navigate = Route.useNavigate();
  const { user } = Route.useRouteContext();
  const { data: subjects } = useSuspenseQuery(subjectListOptions(user.id, q));
  const { rows, page: current, pages } = pageOf(subjects, { sort, page });

  const inputId = useId();
  const input = useRef<HTMLInputElement>(null);
  // The address is the state; the field only holds what is being typed.
  // Back and Forward change `q` without the field.
  useEffect(() => {
    if (input.current !== null) input.current.value = q;
  }, [q]);

  return (
    <>
      <h1 tabIndex={-1}>Subjects</h1>
      <search>
        <form
          action={(form) => {
            const text = form.get("q");
            // A new filter starts at the first page; the order stays.
            return navigate({
              search: (previous) => ({
                ...previous,
                q: typeof text === "string" ? text : "",
                page: 1,
              }),
            });
          }}
        >
          <label htmlFor={inputId}>Name contains</label>
          <input
            ref={input}
            id={inputId}
            name="q"
            type="search"
            maxLength={SUBJECT_SEARCH_MAX}
            defaultValue={q}
          />
          <button type="submit">Search</button>
        </form>
      </search>
      <p>
        <Link
          from={Route.fullPath}
          search={(previous) => ({ ...previous, sort: sort === "name" ? "-name" : "name" })}
        >
          {sort === "name" ? "Sort from Z to A" : "Sort from A to Z"}
        </Link>
      </p>
      {rows.length === 0 ? (
        <p>
          <output>{q === "" ? "No subjects yet." : "No subjects match this search."}</output>
        </p>
      ) : (
        <ul>
          {rows.map((subject) => (
            <li key={subject.id}>
              <Link to="/subjects/$subjectId" params={{ subjectId: subject.id }}>
                {subject.name}
              </Link>
            </li>
          ))}
        </ul>
      )}
      {/* A disabled Link has no href. The tabIndex lets it keep the focus it had. */}
      <nav aria-label="Pages">
        <Link
          from={Route.fullPath}
          search={(previous) => ({ ...previous, page: current - 1 })}
          disabled={current === 1}
          tabIndex={current === 1 ? -1 : 0}
        >
          Previous page
        </Link>{" "}
        <span>
          Page {current} of {pages}
        </span>{" "}
        <Link
          from={Route.fullPath}
          search={(previous) => ({ ...previous, page: current + 1 })}
          disabled={current === pages}
          tabIndex={current === pages ? -1 : 0}
        >
          Next page
        </Link>
      </nav>
    </>
  );
}
