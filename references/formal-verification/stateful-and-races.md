# Stateful components and races with fast-check

Read this when the statement is about a sequence of operations on one
component (a cache, a store, a reducer, a queue, a form state) or about the
order in which asynchronous work finishes (requests, timers, events).

Templates that run as copied:
`templates/formal-verification/stateful.test.ts` and
`templates/formal-verification/race.test.ts`.

When the statement is about several actors, crashes or retries, a model is
owed: read [protocol-models.md](protocol-models.md).

## Contents

- Model-based testing in one paragraph
- Writing the model
- Writing commands
- Running the commands
- Sequences long enough to matter
- Races: the scheduler
- What to wrap, what to await
- Reading a failure
- React components and hooks
- Comparing a rewrite with the old version
- Limits

## Model-based testing in one paragraph

Keep two things side by side: the real component and a model, which is the
contract written as the most obvious data structure. Generate random
sequences of operations. Apply each operation to both and compare what a
caller can observe. The first difference is a counterexample, and the
library shrinks it to the shortest sequence that still differs.

## Writing the model

- The model states the contract, so write it from the statement, not from
  the implementation. It shares no code with the subject.
- Prefer plain data: an array, a `Map`, a counter. A cache with eviction
  is a list of entries from the oldest to the newest.
- The model may be slow and may ignore everything the statement does not
  mention (performance, storage layout).
- When the model needs as much logic as the subject, the statement is too
  wide. Split it.

## Writing commands

One command per public operation:

```ts
class GetCommand implements fc.Command<Model, Cache> {
  constructor(readonly key: string) {}
  check = () => true;
  run(model: Model, real: Cache): void {
    const expected = model.entries.find(([present]) => present === this.key)?.[1];
    if (expected !== undefined) touch(model, this.key, expected);
    expect(real.get(this.key)).toBe(expected);
  }
  toString = () => `get(${this.key})`;
}
```

- `check(model)` says whether the operation is allowed in the current
  model state. It must not change the model. Return `true` when every
  state allows the operation.
- `run(model, real)` applies the operation to both sides, compares what
  the caller sees, and updates the model.
- `toString()` is what the failure report prints. Include the arguments.
- Use `fc.AsyncCommand` and `fc.asyncModelRun` when the operations are
  asynchronous.

## Running the commands

```ts
const commands = fc.commands(
  [
    fc.tuple(key, fc.integer()).map(([name, value]) => new SetCommand(name, value)),
    key.map((name) => new GetCommand(name)),
  ],
  { size: "medium" },
);

const behavesLikeTheModel = (create: (capacity: number) => Cache) =>
  fc.property(fc.integer({ min: 1, max: 2 }), commands, (capacity, sequence) => {
    fc.modelRun(() => ({ model: { entries: [], capacity }, real: create(capacity) }), sequence);
  });
```

The setup function runs for every sequence, so each run starts from a new
subject and a new model.

## Sequences long enough to matter

A stateful bug needs the right operations in the right order. Help the
generator reach them:

- **Small value spaces.** Three keys, capacity one or two. Collisions and
  evictions then happen in almost every run.
- **Enough commands.** The default size gives about ten commands per
  sequence. Many bugs need more: fill, touch, overflow, read. Ask for
  `{ size: "medium" }` or larger.
- **Small configuration.** Generate the configuration too (capacity,
  limits), within a small range.
- **The seeded fault decides.** When the fault survives, the sequences are
  too short or the value space too wide. The template of this skill missed
  its fault with the default size and catches it with `medium`.

## Races: the scheduler

Asynchronous code is correct only when it is correct for every order in
which its awaited work finishes. `fc.scheduler()` generates that order:

```ts
const showsTheLastQuery = (create: (fetcher: Fetcher) => SearchBox) =>
  fc.property(fc.scheduler(), queries, async (scheduler, asked) => {
    const fetcher = scheduler.scheduleFunction(async (query: string) => `answer to ${query}`);
    const box = create(fetcher);

    const pending = asked.map((query) => box.search(query));
    await scheduler.waitIdle();
    await Promise.all(pending);

    expect(box.shown).toBe(`answer to ${asked.at(-1)}`);
  });
```

The wrapped function does not resolve by itself. The scheduler releases
the pending calls one at a time, in an order it generates and can shrink.

Typical statements for this tool:

- the screen shows the answer to the latest request, whatever order the
  answers arrive in;
- two concurrent calls with the same key start one piece of work;
- a save that starts while another save runs does not lose either change;
- after a cancel, no late answer changes the state.

## What to wrap, what to await

- Wrap every asynchronous dependency of the subject: the fetcher, the
  storage call, the timer. Use `scheduleFunction` for a function and
  `schedule(promise)` for one promise. A dependency left unwrapped resolves
  in its natural order and hides the race.
- Start all the work first, without awaiting, and collect the promises.
- `await scheduler.waitIdle()` releases everything that is scheduled,
  including work scheduled by the released work.
- `await scheduler.waitFor(promise)` releases only as much as that promise
  needs. Use it to check a state in the middle.
- `scheduler.waitNext(count)` releases exactly that many calls.
- Then await the collected promises, so a rejection fails the test.

Timers and clocks are dependencies too: pass them in and schedule them, or
the test waits for real time.

## Reading a failure

The counterexample of a scheduler property lists the calls in the order
they were released:

```
Counterexample: [schedulerFor()`
-> [task${2}] function::("!") resolved with value "answer to !"
-> [task${1}] function::(" ") resolved with value "answer to  "`,[" ","!"]]
```

Read it as a story: the second request was answered first, then the first
one, and the old answer stayed on the screen. Then write that order as a
named example test, so it stays covered whatever the seed.
`fc.schedulerFor([2, 1])` builds a scheduler that releases the tasks in
exactly that order.

A command failure prints the configuration and the shortest command
sequence that still differs, for example
`[2,set(c, 0),set(b, 0),get(c),set(a, 0),get(c)]`. Write it as an example
test before changing the code.

## React components and hooks

The same two tools apply, with the component as the subject:

- a reducer or a state machine is a pure function: check it with laws and
  with commands, without rendering;
- a hook or a component that fetches is a race subject: wrap the fetcher
  with the scheduler, render, release the answers, assert what is shown.
  The scheduler accepts an `act` wrapper so that state updates are flushed:
  `fc.scheduler({ act })`.

Keep the logic in plain functions where possible. A law over a reducer is
cheaper and stronger than the same law through a rendered tree.

## Comparing a rewrite with the old version

When a component is rewritten and must behave as before, the old version is
the model: run both on the same generated operations and compare. Decide
first **what** is compared, and write it into the statement:

| Compared | Choose it when | What it does not see |
| --- | --- | --- |
| Every published state, in order | Someone sees or reacts to each one: a rendered value, a store with subscribers, a stream of events | Nothing between two publications |
| Only the final state | The states on the way are not observable, or the contract lets them differ (batching, fewer updates) | A flash of a wrong value on the way |

The two give different answers. A cart that publishes a total of 0 before
each new total agrees with the old cart in the final state and differs in
the published ones:

```ts
function framesOf(create: () => Cart, prices: readonly number[]): number[] {
  const cart = create();
  const frames: number[] = [];
  cart.subscribe((total) => frames.push(total));
  for (const price of prices) cart.add(price);
  return frames;
}

const sameFrames = (before: () => Cart, after: () => Cart) =>
  fc.property(fc.array(fc.integer({ min: 1, max: 9 })), (prices) => {
    expect(framesOf(after, prices)).toEqual(framesOf(before, prices));
  });
```

- Start with every published state. Going down to the final state is a
  decision about the contract, with its reason, not a way to get a pass.
- The old version is a source only for "as before". A bug it has is copied
  by this law: put known bugs into the statement as exceptions.
- Remove the comparison together with the old version. What must keep
  holding stays as laws of its own.

## Limits

- The scheduler controls only what was wrapped. Real network, real timers
  and other processes are outside it.
- One process and one event loop. Two servers, a crash between two writes,
  a message delivered twice: those need a model.
- The search is random. A rare order may be missed in a hundred runs.
  Raise the run count for race properties, and keep every found order as
  an example.
