import { createRootRouteWithContext, Link, Outlet } from "@tanstack/react-router";

import type { Session } from "../session.ts";

export const Route = createRootRouteWithContext<{ session: Session }>()({
  beforeLoad: async ({ context }) => ({
    user: context.session.user() ?? (await context.session.load()),
  }),
  component: () => (
    <>
      <nav>
        <Link to="/">Home</Link> <Link to="/billing">Billing</Link>
      </nav>
      <Outlet />
    </>
  ),
});
