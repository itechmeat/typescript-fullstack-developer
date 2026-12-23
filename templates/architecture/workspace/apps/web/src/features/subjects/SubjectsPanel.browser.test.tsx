/**
 * Template: the feature in a real browser against a small server that speaks
 * the contract. `satisfies` ties each answer to the schema the API is tested
 * with, so a fake that drifts from the contract does not compile.
 *
 * Reading: references/react/testing.md
 */
import type { ErrorCode, SubjectList } from "@app/contract";
import { expect, test, vi } from "vitest";

import { jsonResponse, renderWithProviders } from "../../test/render-with-providers.tsx";
import { SubjectsPanel } from "./index.ts";

// SUBJECT ----------------------------------------------------------------------

const refusal = (code: ErrorCode) => ({ error: { code, message: "not for the screen" } });

function fakeApi(): void {
  const subjects: SubjectList["subjects"] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: RequestInit) => {
      if (init.method !== "POST") return jsonResponse(200, { subjects } satisfies SubjectList);
      if (subjects.length > 0) return jsonResponse(409, refusal("subject_name_taken"));
      subjects.push({
        id: "00000000-0000-4000-8000-000000000001",
        name: "First",
        status: "active",
      });
      return jsonResponse(201, subjects[0]);
    }),
  );
}

test("a new subject appears in the list, and a taken name is explained", async () => {
  fakeApi();
  const screen = await renderWithProviders(<SubjectsPanel />);
  await expect.element(screen.getByText("No subjects yet.")).toBeVisible();

  await screen.getByRole("textbox", { name: "Name" }).fill("First");
  await screen.getByRole("button", { name: "Add" }).click();
  await expect.element(screen.getByRole("listitem")).toHaveTextContent("First");

  await screen.getByRole("textbox", { name: "Name" }).fill("First");
  await screen.getByRole("button", { name: "Add" }).click();
  await expect
    .element(screen.getByRole("alert"))
    .toHaveTextContent("Another subject has this name.");
  await expect.element(screen.getByRole("textbox", { name: "Name" })).toHaveValue("First");
});
