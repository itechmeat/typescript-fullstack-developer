# The layer check

Read this when setting up the check of the borders between modules, reading
its result, or adopting it in existing code. What the borders are is in
[boundaries.md](boundaries.md).

## Enforcing it

The layout of the folders belongs to the topic `architecture`
([../architecture/slices.md](../architecture/slices.md)): the slice is the
first folder, the layers are inside it. This topic owns the check. Write the
structure down in `layers.json`, copied from
`templates/quality-gates/layers.json`:

```json
{
  "include": ["src"],
  "layers": [
    { "name": "domain", "paths": ["src/features/*/domain"] },
    { "name": "application", "paths": ["src/features/*/application"] },
    { "name": "platform", "paths": ["src/platform"] },
    { "name": "adapters", "paths": ["src/features/*/adapters", "src/features/*/index.ts"] },
    {
      "name": "composition",
      "paths": ["src/app.ts", "src/compose.ts", "src/main.ts", "src/features/*/test"]
    }
  ],
  "doors": ["src/features/*"]
}
```

- `layers` lists the lowest first. When two paths match a file, the
  longer path decides, so one file can be placed apart from its folder.
- `*` in a path is one folder name, so a new slice needs no new line.
- `doors` names the folders that are modules. `src/features/*` makes every
  slice a module with a door.
- `aliases` maps import prefixes to folders: `"@/*": "src/*"` or `"@/": "src/"`. List
  every alias of `imports` in `package.json`, of `paths` and of the bundler. An uncovered
  `#`, `@/` or `~/` is a finding (`unresolved`); any other prefix is taken for a package.
- `include` leaves out folders named `dist`, `build`, `coverage` or `out` or with a
  leading dot. The output names each as `not read`; name a source folder of such a name
  in `include` as well. `.d.ts` and component files such as `.vue` are never read.
- `ignore` leaves paths out. Use it for generated code, not for code that
  breaks the rules. A pattern that matches no file under `include` is a
  finding (`stale-ignore`), like an `allow` entry that matches nothing: the
  code it left out is gone, and a stale pattern would hide the next file
  that lands there.

Run it:

```bash
bun <skill>/scripts/quality-gates/layer-check.ts --config layers.json
```

Exit 0 means no finding, 1 means findings, 2 means the configuration is
wrong, a file cannot be read or nothing was scanned. Imports of packages and of
platform modules are not judged: forbid those with the lint rule
`no-restricted-imports` for the folder of the layer. The schema of the file is
`assets/quality-gates/layers.schema.json`.

Run it in the same script as the other checks of the project, so the
author and the build pipeline both call it.

## Reading the result

| Finding | Means | Fix |
| --- | --- | --- |
| `upward` | A file imports from a higher layer | Move the shared part down, or declare a port in the lower layer and pass the implementation in |
| `past-door` | A file reaches inside another module | Import from the door. If the name is not exported there, decide whether it should be public |
| `cycle` | Files import each other | Extract the shared part into a leaf, or invert one edge |
| `unassigned` | A file is in no layer | Classify its folder. This is a decision, not a formality |
| `unresolved` | An import points at no file | Fix the path, or add the alias. An import the check cannot follow is an edge it cannot judge |
| `stale-allow` | An exception that matches nothing | Remove the entry |
| `stale-ignore` | An `ignore` pattern that matches no file under `include` | Remove the pattern |
| `expired-allow` | An exception past its date | Fix the code, or renew the date with the owner's word |

The fix for a finding is never to move a file to another layer in the
configuration so that the arrow points down. The layer of a file follows
from what the file is.

## Adopting the check in an existing codebase

1. Write the layers as the team believes they are.
2. Run the check. The findings are the difference between belief and
   code.
3. Fix what is cheap, and every `unassigned` and `unresolved`. Record the
   other imports in `allow`, for a `cycle` one import of the ring, each with
   the reason, the owner and a date: [exceptions-and-ratchets.md](exceptions-and-ratchets.md).
4. Turn the check on as a gate. From now on nothing new gets in.
5. Work the list down. The check reports every entry that no longer
   matches, so the list cannot rot.
