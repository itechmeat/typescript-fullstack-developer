/** Template: the start page. A static page needs no loader. SUBJECT: the content. */

import { createFileRoute, Link } from "@tanstack/react-router";

export const Route = createFileRoute("/")({
  component: StartPage,
});

function StartPage() {
  return (
    <>
      <h1 tabIndex={-1}>Welcome</h1>
      <p>
        <Link to="/subjects" search={{ sort: "-name" }}>
          Open the subjects, last name first
        </Link>
      </p>
    </>
  );
}
