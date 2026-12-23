# Zod: the order of the work and the vocabulary

The rules are in [overview.md](overview.md). This file is for a whole feature or
review of the topic, and for a word that is not clear. A small change does not need it.

## When the topic applies

1. A value enters the program from outside: an HTTP body, a query, a
   header, an environment variable, a file, a database row, a message from
   a queue or a socket, a response of another service, the output of a
   language model.
2. A value leaves the program and others depend on its shape: an HTTP
   response, a stored document, a message, a JSON Schema for a client or a
   model.
3. A schema is shared by the server and the client, or stored data needs a
   new shape.
4. A Zod error must become an API answer, a form message or a log line.

## The workflow

```
- [ ] 1. Name the border and its direction (in, out or both)
- [ ] 2. Pick the object mode and the parse call for that border (borders.md)
- [ ] 3. Write the schema at module level; derive the types from it
- [ ] 4. Write the failure path: the error shape, the status, the log line
- [ ] 5. Test a valid value, each near miss, and the error shape
- [ ] 6. Shared or stored schema: run scripts/zod/contract-diff.ts against the saved snapshot
- [ ] 7. Run scripts/zod/border-scan.ts and scripts/zod/legacy-scan.ts on the changed folders
```

## Vocabulary

- **Border**: a place where data enters or leaves the program.
- **Schema**: a Zod value that describes and parses one shape.
- **Parse**: check a value and return the typed output, or fail.
- **Issue**: one problem found by a parse: `code`, `path`, `message`.
- **Input side, output side**: what a schema accepts (`z.input`) and what
  it returns (`z.output`). They differ when a schema has a default, a
  transform, a coercion or a codec.
- **Wire form**: the input side of a schema whose value travels as JSON.
- **Codec**: a schema that converts in both directions (`decode`,
  `encode`).
- **Strip, strict, loose**: the three ways an object treats unknown keys.
