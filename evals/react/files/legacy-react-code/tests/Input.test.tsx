// @ts-nocheck
import ReactDOM from "react-dom";
import { act } from "react-dom/test-utils";
import { expect, test } from "vitest";

import { Input } from "../src/Input.tsx";

test("an input has the default size", () => {
  const box = document.createElement("div");
  act(() => {
    ReactDOM.render(<Input label="Name" />, box);
  });
  expect(box.querySelector("input")?.size).toBe(30);
});
