# Functions, generics and type-level code

Read this when writing a signature, adding a generic parameter, fighting
inference, or tempted by conditional and mapped types.

## Contents

- Signatures
- When a generic parameter earns its place
- Constraints and defaults
- Steering inference
- Overloads
- Type-level code
- Callbacks and `this`

## Signatures

- Exported functions state their return type. The declaration is then the
  contract, an accidental change of the body cannot change it silently,
  and errors appear at the function and not at its callers. Under
  `isolatedDeclarations` the compiler demands it.
- Local functions and callbacks may leave the return type to inference.
- A function with three or more parameters, or two of the same type, takes
  one named options object. `resize(width, height)` invites a swap;
  `resize({ width, height })` does not. Name the options type and reuse
  the suffix the neighbours use.
- Parameters are as wide as the function needs (`readonly string[]`,
  `Iterable<string>`), results as narrow as it can promise.
- A function that only reads takes readonly inputs. Names starting with
  `get`, `is`, `has` or `find` do not change anything.
- A boolean parameter that switches behaviour is two functions, or a
  closed set of modes. `load(true)` cannot be read at the call site.
- `void` as a return type means "the result is ignored". A function that
  returns nothing useful returns `void`; one that may return nothing
  returns `T | undefined`.

## When a generic parameter earns its place

A type parameter relates two or more positions of a signature: an input to
the output, or two inputs to each other. One that appears once relates
nothing and should be the plain type.

```ts
// T appears once: it is `unknown` with extra steps
function log<T>(value: T): void;

// T ties the input to the output
function first<T>(items: readonly T[]): T | undefined;
```

Do not add a parameter for a future second use. Write the concrete type
now and make it generic when the second caller exists.

Name parameters for what they are once there is more than one or the
meaning is not obvious: `Item`, `Key`, `Failure`. A single `T` in a small
helper is fine.

## Constraints and defaults

- Constrain to what the body uses: `<Key extends string>`,
  `<Item extends { readonly id: string }>`.
- A default (`<Failure = never>`) is for the common case, so that most
  callers write nothing. A loose default such as `= unknown` gets a comment
  that says why it is loose.
- `extends object` accepts arrays and functions. Use
  `Record<string, unknown>` when a plain record is meant. It refuses a value
  typed by an `interface`: declare that shape with `type`, or constrain to
  the properties the body uses.

## Steering inference

- **`const` type parameters** keep literal types of an argument without
  `as const` at every call: `function route<const Path extends string>(path: Path)`.
- **`NoInfer<T>`** marks a position that must not take part in inference.
  The other positions decide `T`, and this one is checked against it:

  ```ts
  function choose<Option extends string>(options: readonly Option[], initial: NoInfer<Option>): Option;
  choose(["a", "b"], "c"); // error: "c" is not an option
  ```

- When inference gives a type that is too wide, annotate the variable or
  the return type. Do not cast the result.
- An explicit type argument at a call site (`parse<User>(text)`) is a cast
  in disguise when nothing checks it. A function whose type parameter
  appears only in the return type is such a function: make it take a
  parser.

## Overloads

Prefer one signature with a union or a generic. Use overloads only when
the return type depends on the argument in a way a generic cannot say, and
keep them few. The implementation signature is not checked against the
overloads in any strict way, so each overload needs a test.

A function that returns different shapes depending on a flag is usually
two functions.

## Type-level code

Conditional types, `infer`, mapped types with key remapping and template
literal types are for library-like code whose callers gain real checking
from them. In application code they are rarely worth their cost: errors
become unreadable, the type check slows down, and few can maintain them.

- Reach for the built-in utility types first.
- When type-level code is justified, keep each helper small and named,
  and write type tests for it with a positive case and a negative
  control. The form is in
  [../formal-verification/type-level.md](../formal-verification/type-level.md).
- A type that the editor shows as a wall of text is a defect of the
  interface. Give the result a name, or simplify.
- Recursion in types has a depth limit. A type that walks deep data should
  have an explicit bound.

## Callbacks and `this`

- Arrow functions for callbacks. A method passed as a value loses its
  `this`: `items.map(parser.parse)` calls `parse` without the parser.
  Write `(item) => parser.parse(item)`.
- A callback parameter that the caller may ignore is still declared in the
  type. Do not make callback parameters optional to say "you may ignore
  it": every callback may already take fewer parameters.
- `(value: T) => void` accepts a function that returns something. An async
  function passed where `void` is expected creates a promise that nobody
  awaits. See [async.md](async.md).
