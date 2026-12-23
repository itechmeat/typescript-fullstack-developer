import { createRootRoute, Link, Outlet } from "@tanstack/react-router";

export const Route = createRootRoute({
  component: () => (
    <>
      <nav>
        <Link to="/">Home</Link>{" "}
        <Link to="/subjects/$id" params={{ id: "5" }}>
          Subject 5
        </Link>
      </nav>
      <Outlet />
    </>
  ),
});
