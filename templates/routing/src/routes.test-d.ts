/**
 * What the compiler refuses in this route tree. No runner executes this file;
 * `bun run typecheck` reads it. An `@ts-expect-error` line without an error
 * under it is an error itself, so a router that lost its types (no
 * `Register`, a stale route tree) fails here.
 *
 * SUBJECT: one line per mistake that matters in this app.
 * Reading: references/routing/links-and-navigation.md
 * Checked against @tanstack/react-router 1.172.1 and TypeScript 7.1.2.
 */

import { getRouteApi, linkOptions, redirect, type RegisteredRouter } from "@tanstack/react-router";
import { expectTypeOf } from "vitest";

import type { createAppRouter } from "./router.tsx";
import type { SubjectSearch } from "./subject-search.ts";

// Without this every path below would be a plain string.
expectTypeOf<RegisteredRouter>().toEqualTypeOf<ReturnType<typeof createAppRouter>>();

linkOptions({ to: "/subjects", search: { page: 2 } });
linkOptions({ to: "/subjects/$subjectId", params: { subjectId: "s1" } });

// @ts-expect-error no route has this path
linkOptions({ to: "/subject" });
// @ts-expect-error the path param is missing
linkOptions({ to: "/subjects/$subjectId" });
// @ts-expect-error a page is a number
linkOptions({ to: "/subjects", search: { page: "2" } });
// @ts-expect-error free text is still text, although the schema coerces it
linkOptions({ to: "/subjects", search: { q: 2024 } });
// @ts-expect-error the pathless layout is not an address
redirect({ to: "/_authenticated" });

const list = getRouteApi("/_authenticated/subjects/");

/** Hooks are called in a component, so the types are read there. */
export function TypesOfTheList(): null {
  expectTypeOf(list.useSearch()).toEqualTypeOf<SubjectSearch>();
  expectTypeOf(list.useRouteContext().user.name).toEqualTypeOf<string>();
  return null;
}
