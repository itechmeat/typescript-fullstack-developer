# JSON Schema, metadata and model output

Read this when a schema must be published as JSON Schema (API
documentation, a client in another language, a form builder, structured
output of a language model), or when schemas carry titles, descriptions
and examples.

Template: `templates/zod/model-output.ts`.

## Contents

- Export
- Which side to export
- What does not convert
- Metadata and registries
- Several schemas with references
- Structured output of a language model
- JSON Schema into Zod
- Mistakes agents make

## Export

```ts
const jsonSchema = z.toJSONSchema(User);   // or User.toJSONSchema()
```

Checked on Zod 4.6.7:

1. The result carries `$schema` for the target. The default target is
   Draft 2020-12; `target` also takes `"draft-07"`, `"draft-04"` and
   `"openapi-3.0"` (where a nullable string becomes
   `{ type: "string", nullable: true }`).
2. Built-in checks and formats convert: `.min()` to `minLength` or
   `minimum`, `z.email()` to `format: "email"` with its `pattern`,
   `z.int()` to `type: "integer"`. Since Zod 4.6 chained bounds combine
   correctly: `z.number().min(0).max(23).int()` gives `minimum: 0,
   maximum: 23`; Zod 4.5 emitted the safe-integer range instead.
3. Refinements and `.check()` functions are not in the result. A rule that
   a client must know belongs in a built-in check or a format.
4. A default appears as `default`. A schema with an `id` in its metadata
   becomes an entry of `$defs` with a `$ref` at each use.

## Which side to export

`io` chooses the side: `"output"` (the default) or `"input"`.

1. For anything that travels, export `io: "input"`. A request body is the
   input side; a response that the server encodes is also the input side
   (the wire form), and a codec field converts on that side (ISO text)
   while its output side (`Date`) does not.
2. On the input side, a field with a default is not required, and
   `z.object` has no `additionalProperties: false`, which is true: it
   accepts and drops extra keys. `z.strictObject` has it on both sides.
3. The output side describes the parsed value in memory. It is rarely what
   another program needs.

## What does not convert

`z.date()`, `z.bigint()`, `z.int64()`, `z.symbol()`, `z.undefined()`,
`z.map()`, `z.set()`, `z.nan()`, `z.custom()` and the output of a
transform have no JSON Schema form. By default `toJSONSchema` throws on
them, which is the right default: the schema is not describable.

1. Prefer a codec at the border, so the wire side is text and converts.
2. `unrepresentable: "any"` turns each into `{}` (any value): a document
   that promises nothing about the field.
3. A function decides per schema:
   `unrepresentable: ({ zodSchema }) => zodSchema._zod.def.type === "date" ? { type: "string", format: "date-time" } : "throw"`.
4. `override: (ctx) => { ctx.jsonSchema... }` edits the generated schema
   of every node in place, after conversion.

## Metadata and registries

```ts
const Email = z.email().meta({ id: "Email", title: "Email address", description: "Where receipts go" });
```

1. `.meta(data)` stores the data in `z.globalRegistry` for a new schema
   instance and returns it; `.meta()` with no argument reads it. Every
   field is copied into the JSON Schema and wins over generated keywords.
2. Metadata belongs to one schema instance. Checks keep it on Zod 4.6.7,
   wrappers do not: `Email.optional().meta()` is `undefined`, though the
   exported JSON Schema keeps it. Call `.meta()` last when code reads it.
3. `.register(registry, data)` returns the same instance; it is the only
   method that does.
4. `id` must be unique per conversion: two different schemas with the same
   `id` make `toJSONSchema` throw.
5. `.describe("...")` is `.meta({ description })`; write `.meta`.
6. Extra typed fields for the global registry come from declaration
   merging:

   ```ts
   declare module "zod" {
     interface GlobalMeta {
       examples?: unknown[];
     }
   }
   export {};
   ```

7. A custom registry, `z.registry<{ label: string }>()`, holds typed data
   for other purposes (form labels, documentation). Pass it as `metadata`
   to `toJSONSchema` to use it instead of the global one; pass an empty
   registry to drop all metadata.

## Several schemas with references

`z.toJSONSchema(registry)` converts every schema of a registry that has an
`id` and returns `{ schemas: { <id>: ... } }`, with references between
them. `uri: (id) => \`https://example.com/schemas/${id}.json\`` makes the
references absolute. `reused: "ref"` moves a schema used more than once
into `$defs` even without an `id`; `cycles: "ref"` (the default) breaks
recursion with `$ref`.

## Structured output of a language model

The schema sent with the request and the parse of the answer come from
one Zod schema (`templates/zod/model-output.ts`).

1. `z.strictObject`, so `additionalProperties: false` is present.
2. Every key present: "no value" is `.nullable()`, not `.optional()`.
3. No transform, default, refinement or `Date`: the model sees only the
   JSON Schema, and those are missing from it.
4. Descriptions in `.meta({ description })`: the model reads them.
5. The answer is untrusted: `safeParse` it; on failure send
   `z.prettifyError(error)` back for one retry, then give up with a
   recorded error.

Providers accept different subsets of JSON Schema. Check the provider's
list of supported keywords before relying on `pattern`, `format` or
bounds.

## JSON Schema into Zod

`z.fromJSONSchema(jsonSchema)` builds a Zod schema from a JSON Schema. The
documentation marks it experimental and outside the stable API. Use it
only for schemas that arrive at run time (a plugin's settings), never to
define the program's own schemas: write those in Zod and export JSON
Schema from them. Since Zod 4.6 it enforces `minProperties`,
`maxProperties`, `uniqueItems`, `contains`, `minContains` and
`maxContains`. An object built from JSON Schema keeps unknown keys unless
`additionalProperties: false` says otherwise.

## Mistakes agents make

| Mistake | What happens | Instead |
| --- | --- | --- |
| Exporting the output side of a schema with a date codec | Throws, or with `"any"` the field is undocumented | `io: "input"` |
| A rule written as `.refine` that clients must follow | It is missing from the published schema | A built-in check or `z.stringFormat` |
| `.meta()` before `.optional()` | `.meta()` of the wrapper reads `undefined`; `toJSONSchema` still exports it | `.meta()` last when code reads it |
| `.optional()` fields in a model schema | The provider refuses the schema, or the model leaves fields out | `.nullable()` and every key required |
| A hand-written JSON Schema next to the Zod schema | The two drift apart | Generate it with `z.toJSONSchema` |
