/**
 * Template: guarantees carried by the type checker, with type tests.
 * Checked by the type check of the project (`bun run typecheck`) under
 * `strict`. The controls stand in functions that nobody calls, so the file
 * can be imported.
 *
 * How to adapt:
 * 1. Keep the helpers (`Brand`, `assertNever`, `Expect`, `Equal`) once per
 *    project and import them.
 * 2. For each guarantee, add a positive type test and a negative control:
 *    a line marked `@ts-expect-error` that must stay an error. When the
 *    guarantee is lost, the marker itself becomes the compile error.
 *
 * Reading: references/formal-verification/type-level.md
 */

// HELPERS ---------------------------------------------------------------------

declare const brand: unique symbol;

/** A value of `Base` that only a named parser may produce. */
export type Brand<Base, Name extends string> = Base & { readonly [brand]: Name };

/** Fails to compile when a union gains a case that a switch does not handle. */
export function assertNever(value: never): never {
  throw new Error(`unexpected value: ${typeof value === "object" ? "an object" : String(value)}`);
}

export type Equal<A, B> =
  (<T>(value: T) => T extends A ? 1 : 2) extends <T>(value: T) => T extends B ? 1 : 2
    ? true
    : false;
export type Expect<T extends true> = T;

// GUARANTEE 1: ids of different kinds do not mix -------------------------------

export type UserId = Brand<string, "UserId">;
export type OrderId = Brand<string, "OrderId">;

/** The only way to get a `UserId`: the check lives in one place, and gives the brand. */
function isUserId(raw: string): raw is UserId {
  return /^u-[0-9]+$/.test(raw);
}
export function parseUserId(raw: string): UserId | null {
  return isUserId(raw) ? raw : null;
}

declare function loadUser(id: UserId): void;
declare const orderId: OrderId;

export type ParserGivesBrandOrNull = Expect<Equal<ReturnType<typeof parseUserId>, UserId | null>>;

export function idControls(): void {
  // @ts-expect-error an order id is not a user id
  loadUser(orderId);

  // @ts-expect-error a raw string is not a user id until it is parsed
  loadUser("u-1");
}

// GUARANTEE 2: a state holds only the data that belongs to it ------------------

export type Request =
  | { readonly state: "idle" }
  | { readonly state: "loading"; readonly startedAt: number }
  | { readonly state: "done"; readonly value: string }
  | { readonly state: "failed"; readonly error: string };

/** Every state is handled: a new state breaks the build here. */
export function describeRequest(request: Request): string {
  switch (request.state) {
    case "idle":
      return "not started";
    case "loading":
      return `loading since ${request.startedAt}`;
    case "done":
      return request.value;
    case "failed":
      return request.error;
    default:
      return assertNever(request);
  }
}

// @ts-expect-error a finished request carries no error
export const doneWithError: Request = { state: "done", value: "ok", error: "late" };

// @ts-expect-error a loading request must say when it started
export const loadingWithoutStart: Request = { state: "loading" };

// GUARANTEE 3: a transition is allowed only from the right state ---------------

type In<State extends Request["state"]> = Extract<Request, { state: State }>;

export function finish(_request: In<"loading">, value: string): In<"done"> {
  return { state: "done", value };
}

declare const idle: In<"idle">;

export function transitionControls(): void {
  // @ts-expect-error only a loading request can finish
  finish(idle, "value");
}
