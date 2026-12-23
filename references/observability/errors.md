# Errors: once, in full, to the right place

Read this when writing a `catch`, when an error shows up twice or not at all,
when a process dies without a line, or when an error tracker is added. Error
types, codes and causes belong to the topic `typescript`. Checked on
Bun 1.5.0.

## Contents

- Where an error is logged
- What a catch may do
- What the line holds
- A process that dies
- The port to an error tracker
- Alarms
- Errors and fixes

## Where an error is logged

An error is logged where the unit of work ends, and nowhere else:

| Unit of work | Who logs | Event |
| --- | --- | --- |
| A request | `requestEvent()` | `http.request` |
| A job, a timer, a queue message | `runJob()` | `job.run` |
| A stream | Its callback for errors | `stream.ended` |
| The process | `exitOnUnhandledErrors()` | `process.crash` |
| A browser | The route for reports | `browser.error` |

Everything between throws. The place in the middle knows something the end
does not, so it puts that into a new error and keeps the old one:

```ts
try {
  return await notes.load(noteId);
} catch (cause) {
  throw new NoteLoadFailed("cannot load the note", { cause, context: { noteId } });
}
```

## What a catch may do

1. **Throw a new error with the cause.** The normal case.
2. **Return the failure as a value,** when the caller has to decide.
3. **Handle it:** a retry, a fallback. Then the work goes on, so it is
   `warn` or a fact on the event, not `error`.
4. **Ignore it with a written reason.** `catch { /* reason */ }`. The comment
   is the evidence that somebody thought about it.

`log-scan.ts` reports a handler that does none of the four, and a handler
that logs and throws. The second one looks careful and is the usual reason
why one failure is three alarms.

`.catch(() => {})` is the same thing in a shorter form. So is a promise that
nobody awaits.

## What the line holds

```json
{"errorCode":"note-load-failed",
 "err":{"type":"NoteLoadFailed","code":"note-load-failed","message":"cannot load the note",
        "context":{"noteId":"n1"},"stack":"NoteLoadFailed: cannot load the note\n    at ...",
        "causes":[{"type":"Error","code":"ECONNREFUSED","message":"..."}]}}
```

1. **`errorCode` stands on the top level.** It is what is counted, grouped
   and put on the span. Never count by message: a message with an id in it is
   different every time.
2. **The causes are a flat list,** at most five. The last one is usually the
   real reason.
3. **Only `type`, `code`, `message`, `context`, `stack` and the causes are
   printed.** Other properties of an error object are left out: a client
   library may hang the whole request with its headers on it.
4. **`context` is redacted like every field.** So are the message and the
   stack, by the shape of the text.
5. **The client gets none of it.** It gets a code and the request id.

## A process that dies

On Bun 1.5 (checked):

1. Without a handler, an uncaught error ends the process with exit code 1 and
   prints text with parts of the source. A log platform shows a dozen lines
   that belong to nothing.
2. **`uncaughtException` does not receive an unhandled rejection,** as it
   does on Node. Both handlers are needed.
3. With a handler the process does not end by itself. `process-errors.ts`
   ends it.

**Always end the process.** After an uncaught error nobody knows which
locks, transactions and half-written state are left. The supervisor starts a
clean one. A handler that logs and continues turns one crash into a process
that answers wrongly for days.

The template writes the line first, synchronously, and then gives the tracker
two seconds. In the other order a tracker that hangs costs the line.

## The port to an error tracker

`ErrorReporter` has two functions, `report(thrown, place)` and `flush()`.

1. **Start with `consoleReporter`.** It writes `error.reported` with a
   fingerprint: the code, the function that threw and the unit of work.
   Count by it, and a new number is a new kind of failure.
2. **The fingerprint holds no line number and no message.** Lines move with
   every release and messages hold values; both would make every failure
   new.
3. **A vendor is one file.** It imports the SDK, turns `place` into tags and
   maps `flush()`. No other file knows the vendor. Before the thrown value is
   handed over, pass it through `toLogValue()`, or set the filter of the SDK:
   the tracker is one more place where secrets can end up.
4. **Turn off what the SDK does by itself.** Many of them add handlers for
   the process, patch `fetch` and record console calls. The first gives two
   handlers that compete for the end of the process. Read the options of the
   version you install; this topic has not checked any vendor.
5. **Report only defects.** A refusal, a used-up time budget and a client
   that left are not reported. `requestEvent()` keeps to that.

## Alarms

Few, and each one means that a person does something:

1. The part of `failed` requests, without `/ready`, is above a limit for some
   minutes. A part, not a number: ten failures at night are different from ten
   at noon.
2. `process.crash` happened.
3. A job has no `ok` run for longer than its interval allows
   ([background-work.md](background-work.md)).
4. A fingerprint that never appeared before, once a day as a list and not as
   an alarm.

An alarm that was ignored twice is changed or deleted. It teaches everybody
to ignore the next one.

## Errors and fixes

| Symptom | Cause | Fix |
| --- | --- | --- |
| Every failure appears twice | Logged in `onError` or in a service, and again at the end | Log at the end only |
| `err` is missing for a 500 | `return c.json(..., 500)` instead of a throw | Throw |
| The cause is missing | `throw new Error(error.message)` | `{ cause: error }` |
| A rejection kills the process although there is a handler | Only `uncaughtException` is registered | Both handlers |
| Thousands of different errors in the tracker | Grouped by message | Give errors a code |
| Work fails and nothing is logged | A promise without `await`, or an empty handler | `log-scan.ts`, and the lint rule for floating promises |
