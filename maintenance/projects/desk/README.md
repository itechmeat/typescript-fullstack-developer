# Desk

Projects and tasks for small teams. Every customer is an organisation, and its members work together.

- `bun run dev:api` starts the API on port 3000, `bun run dev` the web client on 5173.
- `bun test`, `bun run typecheck` and `bun run build` run before every merge.
- Migrations are in `src/server/db/migrations`. `bun run db:generate` writes a new one from the schema, and
  the server applies them when it starts.
- The API is described in `docs/api.md`, the servers in `docs/deploy.md`.
