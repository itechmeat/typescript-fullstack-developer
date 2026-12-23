# Library

- `apps/api/src/features/<name>/` is a slice. Other slices import only its `index.ts`.
- `architecture.json` lists which slice may import which. `bun run check` compares the code with it.
- `compose.ts` builds the slices and hands each one what it needs.
