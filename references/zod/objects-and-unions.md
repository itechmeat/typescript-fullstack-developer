# Objects, unions and recursive shapes

Read this when writing an object, a record, a union, an enum or a
recursive schema, or when composing schemas from other schemas.

## Contents

- Unknown keys: strip, strict, loose
- Composing objects
- Records
- Enums and literals
- Unions
- Discriminated unions
- Exclusive unions and intersections
- Recursive schemas
- Mistakes agents make

## Unknown keys: strip, strict, loose

| Factory | Unknown key | JSON Schema |
| --- | --- | --- |
| `z.object(shape)` | dropped from the result | `additionalProperties: false` on the output side, nothing on the input side |
| `z.strictObject(shape)` | an `unrecognized_keys` issue | `additionalProperties: false` on both sides |
| `z.looseObject(shape)` | kept in the result | never `additionalProperties: false` |
| `z.object(shape).catchall(schema)` | checked against `schema` and kept | `additionalProperties: <schema>` |

The default per border is in [borders.md](borders.md): strict for request
bodies and configuration files, strip for what other systems send and may
extend, loose only to pass a value on untouched.

Write the mode at the factory, not as a method later (`.strict()`,
`.passthrough()`): the reader sees the mode where the shape is declared.
`.passthrough()` is deprecated; `.strict()` and `.strip()` still work.

Facts checked on Zod 4.6.7:

1. A strict object with an unknown key and a bad value reports both
   issues. Since Zod 4.5 its refinements also run when a key is unknown.
2. A `__proto__` key is always dropped, from any object or record, also in
   loose mode (Zod 4.5).
3. A key whose schema is `z.any()` or `z.unknown()` is required: `{}`
   fails, `{ a: undefined }` passes (Zod 4.4). Add `.optional()` when the
   key may be absent.
4. Symbol keys can be declared in a shape (Zod 4.5); undeclared symbol
   keys are ignored by every mode.

## Composing objects

| Need | Write | Note |
| --- | --- | --- |
| Add fields | `z.object({ ...Base.shape, extra: z.string() })` | The mode is visible and it type-checks faster than chained `.extend()` |
| Add fields to a refined object | `Base.safeExtend({ ... })` | Keeps the refinement; refuses a field whose new type is not assignable to the old one |
| Some fields | `.pick({ a: true })`, `.omit({ a: true })` | Throw on an object that has a refinement |
| All fields optional | `.partial()`, `.exactPartial()` | Throw on an object that has a refinement |
| Nested fields optional too | `z.deepPartial(schema)` | Zod 4.5; a discriminated union inside becomes a plain union |
| Fields required again | `.required()` | |
| Merge two objects | spread both shapes | `.merge()` is deprecated; it took the mode of the second object, so write that factory |

On Zod 4.6.7, `.extend()` on a refined object works when it only adds
keys and keeps the refinement, but throws when it overwrites a key. Use
`.safeExtend()` on refined objects. Put refinements on the final object,
after composing, so `pick` and `partial` remain available on the parts.

Metadata from `.meta()` is kept by checks (`.refine()`, `.min()`) on Zod
4.6.7 and lost by wrappers (`.optional()`, `.nullable()`, `.default()`),
which return a new schema; the JSON Schema export still has it. Call
`.meta()` last when code reads it.

## Records

| Schema | Keys |
| --- | --- |
| `z.record(z.string(), V)` | any string key |
| `z.record(z.enum(["a", "b"]), V)` | exactly `a` and `b`, both required; another key is refused |
| `z.partialRecord(z.enum(["a", "b"]), V)` | `a` and `b`, each optional |
| `z.looseRecord(z.string().regex(re), V)` | keys that match are checked, the rest pass through |
| `z.record(z.int().min(0), V)` | numeric keys written as text |

`z.record` needs both arguments; one argument is a compile error. A value
schema with a default or `.optional()` makes the key optional on the input
side, as in an object.

## Enums and literals

1. `z.enum(["a", "b"])` takes the array literal. An array stored in a
   variable without `as const` infers `string`.
2. `z.enum(TsEnum)` accepts a TypeScript enum or an `as const` object.
   `z.nativeEnum` is deprecated. Since Zod 4.6, `.options` of a numeric
   enum lists only the values, without the reverse mapping.
3. `.enum` gives the object of members (`Fish.enum.Salmon`); `.options`
   the array; `.exclude([...])` and `.extract([...])` derive new enums.
4. `z.literal(["red", "green"])` is a set of literals; `.values` is a
   `Set`.

## Unions

`z.union([A, B])` tries the options in order and returns the first that
passes. Two consequences:

1. With object options in strip mode, a wider object can be cut down to a
   narrower one. `z.union([z.object({ a }), z.object({ a, b })])` parses
   `{ a, b }` as `{ a }`: `b` is lost. Put the widest option first, or use
   a discriminated union.
2. When no option passes, the issue is `invalid_union` at the union's path
   with the message "Invalid input" and the per-option issues nested in
   `errors`. Users see nothing useful. A union of objects that share a tag
   field is a discriminated union.

## Discriminated unions

```ts
const Event = z.discriminatedUnion("type", [
  z.object({ type: z.literal("created"), id: z.uuid() }),
  z.object({ type: z.literal("deleted"), id: z.uuid(), reason: z.string() }),
]);
```

1. Parsing looks up the option by the tag instead of trying each one.
2. An unknown tag gives one issue at the tag path, listing the allowed
   values. A known tag with a bad field gives issues for that option only,
   with exact paths. Both are what an API error needs.
3. The tag can be `z.literal`, `z.enum`, `z.null()` or an optional literal,
   which is how a version field can be missing in old data
   (`templates/zod/stored.ts`).
4. `z.getDiscriminatedOption(Event, "created")` returns one option, typed
   (Zod 4.5).
5. Discriminated unions can be nested; each level uses its own tag.

## Exclusive unions and intersections

`z.xor([A, B])` passes only when exactly one option matches. Objects in
strip mode overlap easily (both accept `{ a, b }`); make the narrower
option strict. `z.xor` is never compiled by `z.compile`.

`z.intersection(A, B)` (or `A.and(B)`) returns no object schema, so
`pick`, `omit` and `extend` are gone. For two objects, spread both shapes.
Keep intersections for an object combined with a pattern record.

## Recursive schemas

Use a getter in the shape:

```ts
const Category = z.object({
  name: z.string(),
  get children() {
    return z.array(Category);
  },
});
type Category = z.output<typeof Category>;
```

1. Mutual recursion works the same way, with a getter in each object.
2. When TypeScript reports that the getter "implicitly has return type
   any", annotate the getter's return type, for example
   `get children(): z.ZodArray<typeof Category>`.
3. Cyclic input (an object that contains itself) parses, and the result
   has the same cycle (Zod 4.5). In Zod Mini this needs
   `z.config({ memoizer: z.memoizer() })` before the schemas are defined.
4. `z.lazy(() => schema)` still exists and is what `z.json()` uses; the
   getter is the documented form for objects.
5. Recursive schemas are not compiled by `z.compile`.

## Mistakes agents make

| Mistake | What happens | Instead |
| --- | --- | --- |
| `z.object` for the body of a new route | A misspelled key such as `emial` is dropped silently; the intended field is missing or takes its default | `z.strictObject`; a route in use keeps `z.object`, see [borders.md](borders.md) |
| `z.strictObject` for another service's response | Their next release breaks this program | `z.object` |
| `z.union` of tagged objects | Useless "Invalid input" errors, and fields lost to the first matching option | `z.discriminatedUnion` |
| `.extend()` that overwrites a field of a refined object | Throws when the module loads | `.safeExtend()`, or compose before refining |
| `z.record(z.enum(keys), V)` for a partial map | Every key is required | `z.partialRecord` |
| `z.object({ data: z.any() })` for an optional field | `{}` is refused since Zod 4.4 | `z.unknown().optional()` |
