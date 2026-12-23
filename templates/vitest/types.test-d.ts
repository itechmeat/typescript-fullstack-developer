/**
 * Template: type tests for a generic API, in a `*.test-d.ts` file. Nothing
 * here runs: the compiler checks it. `bun run typecheck` checks it like any
 * other file, as long as a tsconfig includes it (`templates/vite/tsconfig.test.json`
 * does); with `typecheck.enabled` in the Vitest config each `test` is reported by name. Checked
 * against Vitest 5.1 and TypeScript 7.1.
 *
 * The rules this file follows:
 * 1. Write a type test only for a type that is computed (generics,
 *    conditional or mapped types, overloads). A plain annotation needs none.
 * 2. Every positive statement has a negative one: a line that must not
 *    compile, marked `@ts-expect-error` with the reason.
 * 3. Prefer the type argument form, `toEqualTypeOf<T>()`: its error message
 *    names the expected and the actual type.
 *
 * How to adapt: replace the SUBJECT block with an import of the real API.
 *
 * Reading: references/vitest/type-tests.md
 */
import { assertType, describe, expectTypeOf, test } from "vitest";

// SUBJECT (replace with an import) ------------------------------------------

interface Events {
  "user.created": { readonly id: string; readonly email: string };
  "user.deleted": { readonly id: string };
}

type Handler<K extends keyof Events> = (payload: Events[K]) => void;

declare function on<K extends keyof Events>(name: K, handler: Handler<K>): () => void;

// Tests ---------------------------------------------------------------------

describe("on", () => {
  test("the handler receives the payload of the named event", () => {
    on("user.created", (payload) => {
      expectTypeOf(payload).toEqualTypeOf<{ readonly id: string; readonly email: string }>();
    });
    on("user.deleted", (payload) => {
      expectTypeOf(payload).toEqualTypeOf<{ readonly id: string }>();
    });
  });

  test("returns a function that removes the handler", () => {
    expectTypeOf(on<"user.deleted">).returns.toEqualTypeOf<() => void>();
  });

  test("refuses an unknown event and a handler for another event", () => {
    // @ts-expect-error "user.renamed" is not an event
    assertType(on("user.renamed", () => {}));
    // @ts-expect-error the payload of "user.deleted" has no email
    assertType(on("user.deleted", (payload: Events["user.created"]) => payload.email));
  });
});
