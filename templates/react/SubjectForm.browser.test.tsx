/**
 * Template: tests of a form by what a user does and sees: type, submit,
 * read the message. No test reads the component's state.
 *
 * Reading: references/react/testing.md, references/react/events-and-forms.md
 */
import { afterEach, expect, test, vi } from "vitest";

import { jsonResponse, renderWithProviders } from "./render-with-providers.tsx";
import { NewSubject } from "./subject-queries.ts";
import { SubjectForm } from "./SubjectForm.tsx";
import { SubjectSearch } from "./SubjectList.tsx";

afterEach(() => {
  vi.unstubAllGlobals();
});

// SUBJECT -------------------------------------------------------------------

test("a refused value keeps the text and points at the field", async () => {
  const fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  const screen = await renderWithProviders(<SubjectForm userId="u1" />);
  const name = screen.getByRole("textbox", { name: "Name" });

  await name.fill("   ");
  await screen.getByRole("button", { name: "Create" }).click();

  await expect.element(name).toHaveAttribute("aria-invalid", "true");
  await expect.element(name).toHaveAccessibleDescription("Enter a name");
  await expect.element(name).toHaveValue("   ");
  expect(fetchMock).not.toHaveBeenCalled();
});

test("a valid value is saved, announced and cleared", async () => {
  const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
    // The form sends its input as JSON text; the fake server reads it with the shared schema.
    if (typeof init?.body !== "string") throw new Error("expected a JSON body");
    const sent = NewSubject.parse(JSON.parse(init.body));
    return jsonResponse(201, { id: "s9", name: sent.name });
  });
  vi.stubGlobal("fetch", fetchMock);
  const onCreated = vi.fn();
  const screen = await renderWithProviders(<SubjectForm userId="u1" onCreated={onCreated} />);
  const name = screen.getByRole("textbox", { name: "Name" });

  await name.fill("Gamma");
  await screen.getByRole("button", { name: "Create" }).click();

  await expect.element(screen.getByRole("status")).toHaveTextContent("Saved Gamma.");
  await expect.element(name).toHaveValue("");
  expect(onCreated).toHaveBeenCalledExactlyOnceWith({ id: "s9", name: "Gamma" });
});

test("a refusal of the server keeps the text and says so", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => jsonResponse(409, { message: "taken" })),
  );
  const screen = await renderWithProviders(<SubjectForm userId="u1" />);
  const name = screen.getByRole("textbox", { name: "Name" });

  await name.fill("Delta");
  await screen.getByRole("button", { name: "Create" }).click();

  await expect.element(screen.getByRole("status")).toMatchTextContent("Saving failed");
  await expect.element(name).toHaveValue("Delta");
});

test("a lost answer does not say that nothing was saved", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    }),
  );
  const screen = await renderWithProviders(<SubjectForm userId="u1" />);

  await screen.getByRole("textbox", { name: "Name" }).fill("Delta");
  await screen.getByRole("button", { name: "Create" }).click();

  await expect.element(screen.getByRole("status")).toMatchTextContent("It may be saved");
});

test("while the save runs the field is read-only and a second click sends nothing", async () => {
  const answer = Promise.withResolvers<Response>();
  const fetchMock = vi.fn(() => answer.promise);
  vi.stubGlobal("fetch", fetchMock);
  const screen = await renderWithProviders(<SubjectForm userId="u1" />);
  const name = screen.getByRole("textbox", { name: "Name" });

  await name.fill("Epsilon");
  await screen.getByRole("button", { name: "Create" }).click();
  await expect.element(name).toHaveAttribute("readonly");
  // `force`: the test waits for a button that is not aria-disabled, a user does not.
  await screen.getByRole("button", { name: "Saving" }).click({ force: true });

  answer.resolve(jsonResponse(409, { message: "taken" }));
  await expect.element(name).not.toHaveAttribute("readonly");
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

test("a save shows the new record in a list that is already loaded", async () => {
  const stored = [{ id: "s1", name: "Alpha" }];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method !== "POST") return jsonResponse(200, stored);
      stored.push({ id: "s2", name: "Eta" });
      return jsonResponse(201, { id: "s2", name: "Eta" });
    }),
  );
  const screen = await renderWithProviders(
    <>
      <SubjectForm userId="u1" />
      <SubjectSearch userId="u1" />
    </>,
  );
  await expect.element(screen.getByText("Alpha")).toBeVisible();

  await screen.getByRole("textbox", { name: "Name" }).fill("Eta");
  await screen.getByRole("button", { name: "Create" }).click();

  await expect.element(screen.getByText("Eta", { exact: true })).toBeVisible();
});

test("a save during the first load of the list still shows the new record", async () => {
  const firstLoad = Promise.withResolvers<Response>();
  let lists = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn((_url: string, init?: RequestInit) => {
      if (init?.method === "POST")
        return Promise.resolve(jsonResponse(201, { id: "s9", name: "Zeta" }));
      lists += 1;
      return lists === 1
        ? firstLoad.promise
        : Promise.resolve(jsonResponse(200, [{ id: "s9", name: "Zeta" }]));
    }),
  );
  const screen = await renderWithProviders(
    <>
      <SubjectForm userId="u1" />
      <SubjectSearch userId="u1" />
    </>,
  );
  await screen.getByRole("textbox", { name: "Name" }).fill("Zeta");
  await screen.getByRole("button", { name: "Create" }).click();
  await expect.element(screen.getByText("Saved Zeta.")).toBeVisible();
  // The answer of the first load is older than the save.
  firstLoad.resolve(jsonResponse(200, []));

  await expect.element(screen.getByText("Zeta", { exact: true })).toBeVisible();
});
