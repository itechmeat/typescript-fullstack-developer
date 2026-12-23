import { createFileRoute, useNavigate } from "@tanstack/react-router";

export const Route = createFileRoute("/sign-in")({ component: SignIn });

function SignIn() {
  const { session } = Route.useRouteContext();
  const navigate = useNavigate();
  return (
    <form
      action={async (data) => {
        await session.signIn(String(data.get("name")));
        await navigate({ to: "/" });
      }}
    >
      <label>
        Name <input name="name" required />
      </label>
      <button type="submit">Sign in</button>
    </form>
  );
}
