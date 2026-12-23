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

/** With `isLate` the write happens and the answer is a timeout. */
function fakeApi(isLate = false): void {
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
      return isLate ? jsonResponse(504, refusal("timeout")) : jsonResponse(201, subjects[0]);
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

test("after a timeout the list shows what the server has", async () => {
  fakeApi(true);
  const screen = await renderWithProviders(<SubjectsPanel />);
  await screen.getByRole("textbox", { name: "Name" }).fill("First");
  await screen.getByRole("button", { name: "Add" }).click();
  await expect
    .element(screen.getByRole("alert"))
    .toHaveTextContent("It may have been created. Look at the list before you try again.");
  await expect.element(screen.getByRole("listitem")).toHaveTextContent("First");
});

test("a refusal that the form has no text for does not claim that something was written", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: RequestInit) =>
      init.method === "POST"
        ? jsonResponse(429, refusal("too_many_requests"))
        : jsonResponse(200, { subjects: [] } satisfies SubjectList),
    ),
  );
  const screen = await renderWithProviders(<SubjectsPanel />);
  await screen.getByRole("textbox", { name: "Name" }).fill("First");
  await screen.getByRole("button", { name: "Add" }).click();
  await expect
    .element(screen.getByRole("alert"))
    .toHaveTextContent("The subject was not created. Try again later.");
});
