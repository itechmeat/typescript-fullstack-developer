import { flushPromises, mount } from "@vue/test-utils";
import { afterEach, expect, test, vi } from "vitest";

import CustomersPage from "./CustomersPage.vue";

afterEach(() => vi.unstubAllGlobals());

test("lists the customers", async () => {
  vi.stubGlobal("fetch", async () => Response.json([{ id: 1, name: "Berg", city: "Oslo" }]));
  const page = mount(CustomersPage);
  await flushPromises();
  expect(page.findAll("tbody tr").map((row) => row.text())).toEqual(["BergOslo"]);
});

test("says when they do not load", async () => {
  vi.stubGlobal("fetch", async () => new Response("", { status: 503 }));
  const page = mount(CustomersPage);
  await flushPromises();
  expect(page.get("[role=alert]").text()).toContain("503");
});
