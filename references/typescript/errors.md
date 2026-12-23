# Errors and failures

Read this when a function can fail, when writing `throw`, `try` or
`catch`, when wrapping an error, or when defining the errors of a module.

## Contents

- Two kinds of failure
- Failures as values
- Thrown errors
- Catching
- Wrapping
- One shape at a border
- No silent fallback
- Scripts and entry points
- Checklist

## Two kinds of failure

| Kind | Examples | Form |
| --- | --- | --- |
| Expected: a caller must decide what to do | Invalid input, not found, a conflict, a refused permission, a limit reached | A value in the return type |
| Unexpected: nobody at the call site can handle it | A broken invariant, a defect, an impossible state, a missing configuration at start | A thrown error |

The test: would a careful caller write code for this case? Then it is in
the return type, where the compiler makes every caller look at it. A
thrown error is invisible in a signature, so an expected failure that is
thrown gets forgotten.

Do not use `throw` for control flow, and do not return a value for a
defect. A function that returns `undefined` when its own invariant broke
moves the crash to a later, stranger place.

## Failures as values

The shape is a union with a boolean tag. `templates/typescript/result.ts`
has it with its helpers.

```ts
type Result<T, E> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: E };
```

- The failure carries a `reason` from a closed set and a `message` for a
  person. Callers switch on the reason and never read the message.
- Narrow before reading: `if (!result.ok) return result;`. The compiler
  refuses `result.value` before that.
- Keep the reason intact on the way up. A layer may add context; it does
  not replace a specific reason with a general one.
- "Not found" for a lookup is often simply `T | undefined`. A Result is
  for failures with more than one reason or with data.
- Do not build a library of combinators around it. `ok`, `err` and a
  `switch` are enough; chains of `map` and `andThen` hide control flow that
  an `if` shows.
- When a dependency reports failures in its own form (an object with
  `data` and `error`, a rejected promise, a status code), convert to the
  form of the project in exactly one layer, the adapter for that
  dependency.

## Thrown errors

- Throw only instances of `Error` or a subclass. A thrown string has no
  stack and no cause.
- The errors of a module are classes with a stable `code`, built on one
  base class: `templates/typescript/errors.ts`. Callers and logs match on
  the code. The message may change; the code may not.
- The message says what happened and to which thing, with the
  identifiers: `no config file at /etc/app.json`, not `invalid config`.
  No secrets and no whole payloads in a message or in the context.
- Under `erasableSyntaxOnly` a class declares its fields and assigns them
  in the constructor. Parameter properties are refused.
- A thrown error for a broken invariant names the invariant, so the
  reader knows which earlier check should have caught the case.

## Catching

- The caught value has the type `unknown`. Anything can be thrown. Narrow
  it with `instanceof` or by its code before reading a property.
- Catch only what the code can handle at that place, and rethrow the
  rest:

  ```ts
  try {
    return await readProfile(id);
  } catch (error) {
    if (hasCode(error, "profile-missing")) return undefined;
    throw error;
  }
  ```

- Keep the `try` block around the one call that can throw the expected
  error. A wide block catches errors from lines that were never meant.
- Never swallow. These are all the same defect: an empty `catch`, a
  `catch` that only logs and continues as if the work had been done, a
  `catch` that returns an empty list or a default.
- Log an error once, at the place that handles it. Logging at every level
  on the way up produces five reports of one failure.
- `finally` is for releasing what was acquired. For that purpose prefer
  `using`, described in [async.md](async.md).

## Wrapping

When a low-level error crosses into a layer with its own vocabulary, wrap
it: a new error of the upper layer with the original as `cause`.

```ts
throw new ConfigUnreadableError(`the config file ${path} is not valid JSON`, { cause, context: { path } });
```

- Always pass the `cause`. Without it the original stack and message are
  gone, and the report says only that something failed.
- Add the identifiers the upper layer knows: which file, which user,
  which request.
- Do not wrap at every level. Wrap where the meaning changes.

## One shape at a border

A public interface (an HTTP API, a command line, a message protocol)
reports failures in one shape, produced in one place. The handlers inside
return Results or throw coded errors; one function at the border turns
them into the response. Internal messages, stacks and causes stay in the
log and do not reach the client.

## No silent fallback

- A fallback exists only when the specification asks for one, and it is
  visible: logged, counted, or returned as a marked value.
- A default for a missing required value hides a configuration error
  until production. Fail at start with the name of the missing value.
- A placeholder return, a stub or a fake standing in for the real thing
  is not a partial implementation. It is a defect with a green test. When
  something cannot be done, say so and stop.
- Do not add checks for states that the types and the parser at the
  border already exclude. Such a branch cannot be tested and tells the
  reader that the types are not to be trusted.

## Scripts and entry points

- An entry point catches at the top, prints the error with its causes and
  sets a non-zero exit code. A `main()` that is not awaited and waits on a
  promise that never settles, or an `unhandledRejection` handler that only
  logs, leaves a process that exits with 0.

  ```ts
  try {
    await main();
  } catch (error) {
    console.error(causeChain(error).join("\n  caused by: "));
    process.exitCode = 1;
  }
  ```

- Set `process.exitCode`, and close in a `finally` what `main` opened (a
  server, a pool, a timer): an open handle keeps the failed process alive.
  `process.exit()` cuts off pending writes.
- A library never prints. It returns, throws, or writes to a log
  interface the application handed in.

## Checklist

- Every expected failure is in a return type, with a closed reason.
- Every `throw` throws an `Error` subclass with a code.
- Every `catch` narrows, handles a named case and rethrows the rest.
- Every wrap passes `cause`.
- No empty `catch`, no log-and-continue, no default in place of an error.
- The process exits non-zero when the work failed.
