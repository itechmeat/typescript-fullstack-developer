# Comparing a rewrite with the old version

Read this when code is rewritten and must behave as before. The commands and
the scheduler it uses are in [stateful-and-races.md](stateful-and-races.md).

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
