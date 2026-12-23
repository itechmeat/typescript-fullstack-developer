/**
 * One aggregate of a domain model: a cluster of data that changes only
 * through its own operations, each of which keeps the invariants.
 *
 * Invariants of the SUBJECT (an order):
 *   I1  the total equals the sum of quantity times unit price of its lines
 *   I2  a line has a whole quantity of at least 1
 *   I3  lines change only while the order is open
 *   I4  an order with no line cannot be placed
 *
 * The types do not enforce I1, I2 and I4: a literal or a spread copy in
 * another module can break them and still compiles. Build and change an
 * order only with the operations, and run `brokenInvariants` on one that
 * comes from outside, such as a stored row.
 *
 * The module is pure: no clock, no I/O, no identifiers made here. Whatever
 * comes from outside enters as a parameter. That is what lets one law
 * cover every sequence of operations.
 *
 * Replace the block marked SUBJECT. Keep the shape: states as a union,
 * operations as functions from a state to a Result, a closed set of
 * refusal reasons, an invariant function the tests call.
 */

export type Result<T, E> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: E };
const ok = <T>(value: T): Result<T, never> => ({ ok: true, value });
const refuse = <const E>(error: E): Result<never, E> => ({ ok: false, error });

// SUBJECT ----------------------------------------------------------------------

/** Words of the domain as types. A Sku cannot be passed where an OrderId is wanted. */
declare const brand: unique symbol;
type Brand<Base, Name extends string> = Base & { readonly [brand]: Name };
export type OrderId = Brand<string, "OrderId">;
export type Sku = Brand<string, "Sku">;
/** Money in the smallest unit of the currency. Never a fraction. */
export type Cents = Brand<number, "Cents">;

/** The one place each word is given its brand: a predicate that checks what the word means. */
export const isOrderId = (raw: string): raw is OrderId => raw.length > 0;
export const isSku = (raw: string): raw is Sku => raw.length > 0;
export const isCents = (value: number): value is Cents => Number.isSafeInteger(value);

export interface OrderLine {
  readonly sku: Sku;
  readonly quantity: number;
  readonly unitPrice: Cents;
}

/** Each state has exactly the data it has. A placed order carries its time; an open one cannot. */
export type Order =
  | {
      readonly status: "open";
      readonly id: OrderId;
      readonly lines: readonly OrderLine[];
      readonly total: Cents;
    }
  | {
      readonly status: "placed";
      readonly id: OrderId;
      readonly lines: readonly OrderLine[];
      readonly total: Cents;
      readonly placedAt: number;
    };

export const REFUSALS = [
  "not-open",
  "bad-quantity",
  "too-large",
  "unknown-line",
  "empty-order",
  "bad-time",
] as const;
export type Refusal = (typeof REFUSALS)[number];

function sumOf(lines: readonly OrderLine[]): number {
  return lines.reduce((sum, line) => sum + line.quantity * line.unitPrice, 0);
}

/** False when a number of the order is too large to be exact. The input decides that, so it is refused. */
function fits(lines: readonly OrderLine[]): boolean {
  const size = lines.reduce((sum, line) => sum + Math.abs(line.quantity * line.unitPrice), 0);
  return isCents(size) && lines.every((line) => Number.isSafeInteger(line.quantity));
}

/** Lines that fit have an exact total: anything else is a bug in this module. */
function totalOf(lines: readonly OrderLine[]): Cents {
  const sum = sumOf(lines);
  if (!isCents(sum)) throw new RangeError(`the total ${sum} is not a whole number of cents`);
  return sum;
}

export function openOrder(id: OrderId): Order {
  return { status: "open", id, lines: [], total: totalOf([]) };
}

function withLines(
  order: Extract<Order, { status: "open" }>,
  lines: readonly OrderLine[],
): Result<Order, Refusal> {
  return fits(lines) ? ok({ ...order, lines, total: totalOf(lines) }) : refuse("too-large");
}

/** Adding a sku that is already on the order raises its quantity; the price of the first line stays. */
export function addLine(
  order: Order,
  sku: Sku,
  quantity: number,
  unitPrice: Cents,
): Result<Order, Refusal> {
  if (order.status !== "open") return refuse("not-open");
  if (!Number.isInteger(quantity) || quantity < 1) return refuse("bad-quantity");
  const existing = order.lines.find((line) => line.sku === sku);
  const lines =
    existing === undefined
      ? [...order.lines, { sku, quantity, unitPrice }]
      : order.lines.map((line) =>
          line.sku === sku ? { ...line, quantity: line.quantity + quantity } : line,
        );
  return withLines(order, lines);
}

export function removeLine(order: Order, sku: Sku): Result<Order, Refusal> {
  if (order.status !== "open") return refuse("not-open");
  if (!order.lines.some((line) => line.sku === sku)) return refuse("unknown-line");
  return withLines(
    order,
    order.lines.filter((line) => line.sku !== sku),
  );
}

/** The time comes from the caller. The domain does not read a clock. */
export function placeOrder(order: Order, now: number): Result<Order, Refusal> {
  if (order.status !== "open") return refuse("not-open");
  if (order.lines.length === 0) return refuse("empty-order");
  if (!Number.isFinite(now)) return refuse("bad-time");
  return ok({
    status: "placed",
    id: order.id,
    lines: order.lines,
    total: order.total,
    placedAt: now,
  });
}

/**
 * The invariants as one function over a state. The law in the test calls
 * it after every operation. It returns the names of the broken ones, so a
 * counterexample says what broke.
 */
export function brokenInvariants(order: Order): string[] {
  const broken: string[] = [];
  if (order.total !== sumOf(order.lines)) broken.push("I1 total equals the sum of the lines");
  if (order.lines.some((line) => !Number.isInteger(line.quantity) || line.quantity < 1))
    broken.push("I2 whole quantity of at least 1");
  if (new Set(order.lines.map((line) => line.sku)).size !== order.lines.length)
    broken.push("one line per sku");
  if (order.status === "placed" && order.lines.length === 0)
    broken.push("I4 a placed order has a line");
  return broken;
}
