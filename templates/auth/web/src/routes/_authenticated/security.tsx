/**
 * Template: the page of a user's own sign-in methods, behind the guard of
 * the topic `routing`. After copying it, start Vite or run `bunx vite build`
 * once: the router plugin adds it to `src/routeTree.gen.ts`. `bun run build`
 * does not get there, because its type check needs the new tree first.
 *
 * SUBJECT: the page. Reading: references/auth/passkeys-and-two-factor.md
 */
import { createFileRoute } from "@tanstack/react-router";

import { PasskeySettings } from "#app/PasskeySettings.tsx";

export const Route = createFileRoute("/_authenticated/security")({
  head: () => ({ meta: [{ title: "Security - Subjects app" }] }),
  component: SecurityPage,
});

function SecurityPage() {
  const { user } = Route.useRouteContext();
  return (
    <>
      <h1 tabIndex={-1}>Security</h1>
      <PasskeySettings userId={user.id} />
    </>
  );
}
