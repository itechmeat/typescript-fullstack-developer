import { describe, expect, test } from "bun:test";

import * as fc from "fast-check";

import {
  addLine,
  brokenInvariants,
  isCents,
  isOrderId,
  isSku,
  openOrder,
  placeOrder,
  REFUSALS,
  removeLine,
} from "./aggregate.ts";
import type { Cents, Order, OrderId, Refusal, Result, Sku } from "./aggregate.ts";

/**
 * The evidence for this aggregate, strongest first:
 *   types     a placed order without `placedAt`, or a Sku used as an
 *             OrderId, does not compile (the controls below)
 *   law       after every sequence of operations all invariants hold, and
 *             a placed order never changes again
 *   examples  only what the law does not say: the exact outcome of the
 *             cases the specification names
 * No further example tests are owed. One per operation and input class
 * would repeat the law.
 */

/** Test values pass the same checks as any other value; a cast would skip them. */
function given<Raw, Branded extends Raw>(raw: Raw, check: (raw: Raw) => raw is Branded): Branded {
  if (!check(raw)) throw new Error(`test value ${String(raw)} fails its check`);
  return raw;
}
const id: OrderId = given("o-1", isOrderId);
const sku = (name: string): Sku => given(name, isSku);
const cents = (value: number): Cents => given(value, isCents);

// Types: compiled, never run.
// @ts-expect-error a placed order must carry the time it was placed
export const placedWithoutTime: Order = { status: "placed", id, lines: [], total: cents(0) };
// @ts-expect-error a sku is not an order id
export const wrongId: Order = openOrder(sku("a"));

// Law -------------------------------------------------------------------------

type Command =
  | {
      readonly kind: "add";
      readonly sku: Sku;
      readonly quantity: number;
      readonly unitPrice: Cents;
    }
  | { readonly kind: "remove"; readonly sku: Sku }
  | { readonly kind: "place"; readonly now: number };

const skus = fc.constantFrom(sku("a"), sku("b"), sku("c"));
const command: fc.Arbitrary<Command> = fc.oneof(
  fc.record({
    kind: fc.constant("add" as const),
    sku: skus,
    // Bad quantities are generated on purpose: the refusal is part of the law.
    quantity: fc.oneof(fc.integer({ min: -2, max: 5 }), fc.constant(1.5)),
    unitPrice: fc.integer({ min: 0, max: 10_000 }).map(cents),
  }),
  fc.record({ kind: fc.constant("remove" as const), sku: skus }),
  fc.record({ kind: fc.constant("place" as const), now: fc.integer({ min: 0, max: 1_000 }) }),
);

type Operations = {
  readonly addLine: typeof addLine;
  readonly removeLine: typeof removeLine;
  readonly placeOrder: typeof placeOrder;
};

function apply(operations: Operations, order: Order, step: Command): Result<Order, Refusal> {
  switch (step.kind) {
    case "add":
      return operations.addLine(order, step.sku, step.quantity, step.unitPrice);
    case "remove":
      return operations.removeLine(order, step.sku);
    case "place":
      return operations.placeOrder(order, step.now);
    default:
      throw new Error(`unknown command ${JSON.stringify(step satisfies never)}`);
  }
}

/** The law as a factory, so the same law runs against the real operations and against a seeded fault. */
const invariantsHold = (operations: Operations) =>
  fc.property(fc.array(command, { maxLength: 30 }), (steps) => {
    let order = openOrder(id);
    for (const step of steps) {
      const before = order;
      const result = apply(operations, order, step);
      if (result.ok) order = result.value;
      else expect(REFUSALS).toContain(result.error);
      expect(brokenInvariants(order)).toEqual([]);
      // I3: once placed, nothing changes any more.
      if (before.status === "placed") expect(order).toBe(before);
      // A remove succeeds exactly when the line was there.
      if (step.kind === "remove" && before.status === "open") {
        expect(result.ok).toBe(before.lines.some((line) => line.sku === step.sku));
      }
    }
  });

describe("order", () => {
  test("law: every sequence of operations keeps the invariants", async () => {
    await fc.assert(invariantsHold({ addLine, removeLine, placeOrder }));
  });

  test("the law catches a seeded fault: a remove that forgets the total", async () => {
    const faulty: Operations = {
      addLine,
      placeOrder,
      removeLine: (order, target) => {
        const result = removeLine(order, target);
        return result.ok ? { ok: true, value: { ...result.value, total: order.total } } : result;
      },
    };
    await expect(fc.assert(invariantsHold(faulty))).rejects.toThrow();
  });

  test("the law reaches a placed order (witness)", async () => {
    const samples = await fc.sample(fc.array(command, { maxLength: 30 }), {
      numRuns: 200,
      seed: 7,
    });
    const placed = samples.filter((steps) => {
      let order = openOrder(id);
      for (const step of steps) {
        const result = apply({ addLine, removeLine, placeOrder }, order, step);
        if (result.ok) order = result.value;
      }
      return order.status === "placed";
    });
    expect(placed.length).toBeGreaterThan(0);
  });

  // Examples: the pair the specification names, and nothing more.
  test("example: adding a sku twice raises the quantity and keeps the first price", () => {
    const first = addLine(openOrder(id), sku("a"), 2, cents(500));
    if (!first.ok) throw new Error("the first add was refused");
    const second = addLine(first.value, sku("a"), 1, cents(999));
    expect(second).toEqual({
      ok: true,
      value: {
        status: "open",
        id,
        lines: [{ sku: sku("a"), quantity: 3, unitPrice: cents(500) }],
        total: cents(1500),
      },
    });
  });

  test("near miss: an empty order is refused, not placed", () => {
    expect(placeOrder(openOrder(id), 1)).toEqual({ ok: false, error: "empty-order" });
  });
});
