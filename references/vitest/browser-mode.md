# Browser mode and component tests

Read this when testing React components, anything that depends on CSS,
focus, layout or real events, when setting up browser mode, or when a
component test is slow or flaky. Facts checked on Vitest 5.1.2 with
`@vitest/browser-playwright` 5.1.2, Playwright 1.66.1 (Chromium headless
shell 161), `vitest-browser-react` 2.3.0, React 19.3 and Base UI 1.10.

## Contents

- Why a real browser
- Setup
- Writing a component test
- Finding elements
- Acting
- Asserting
- What to test in a component, and what not
- Timeouts, traces and debugging
- Errors and fixes

## Why a real browser

jsdom and happy-dom imitate the DOM in Node: no layout, a partial CSS
cascade, no real focus order, simplified events. A component can pass there and be
broken for users. Browser mode runs the test file inside Chromium through
Playwright, with the app's Vite pipeline, so CSS Modules, `:focus-visible`,
`data-*` state attributes of Base UI parts and pointer events behave as in
the app. Measured: a CSS Module class applied the real computed
background colour in the test.

The cost is a browser start per run (about half a second for the template
project on a warm cache). That is the default for components anyway.

## Setup

```bash
bun add -d @vitest/browser-playwright playwright vitest-browser-react
bunx playwright install --with-deps --only-shell chromium
```

1. The config needs a provider and at least one instance. Keep component
   tests in their own project, as in `templates/vitest/vitest.config.ts`:
   files named `*.browser.test.tsx` run in the browser, the rest on Node.
2. **Set `headless: true`.** The default is headless only in CI; outside
   CI Vitest opens a browser window with its UI, which an agent cannot use.
   Debug with `--browser.headless=false`.
3. `--only-shell` installs only the headless shell, which is all a
   headless run needs. Install the version the installed `playwright`
   package expects: run the install from the project, after `bun install`.
4. The page is served on port 23315 since 5.1 (63315 before), set with the
   top-level `api` option; `browser.api` has had no effect since 5.0.
5. Timeouts are longer in browser mode: 15 000 ms per test, 30 000 ms per
   hook.
6. Each instance (a browser of `browser.instances`) counts as a worker
   against `maxWorkers`.

## Writing a component test

`templates/vitest/SubjectToggle.browser.test.tsx`:

```tsx
import { expect, test, vi } from "vitest";
import { render } from "vitest-browser-react";

test("turns on when clicked and reports the new state once", async () => {
  const onCheckedChange = vi.fn();
  const screen = await render(<SubjectToggle label="Email alerts" onCheckedChange={onCheckedChange} />);
  const toggle = screen.getByRole("switch", { name: "Email alerts" });

  await toggle.click();

  await expect.element(toggle).toBeChecked();
  expect(onCheckedChange).toHaveBeenCalledExactlyOnceWith(true);
});
```

1. **`render` is async**: await it. It returns locators bound to the
   rendered container.
2. The default entry `vitest-browser-react` removes the rendered
   component before the next test. The `vitest-browser-react/pure` entry
   does not; use the default.
3. Wrap providers (router, theme, query client) with the `wrapper` option
   of `render`, in one helper module of the project, not in every test.
4. Prefer `vitest-browser-react` to `@testing-library/react` in browser
   mode: its locators retry and work with `expect.element` and the
   built-in user events. Interactions come from `vitest/browser`, not from
   `@testing-library/user-event`.
5. React strict mode is off by default; `configure({ reactStrictMode:
   true })` from `vitest-browser-react/pure` turns it on.

## Finding elements

Find an element the way a user or a screen reader does. In order:

1. `getByRole(role, { name })`: buttons, switches, links, headings,
   textboxes by their accessible name.
2. `getByLabelText(text)`: form fields by their label.
3. `getByPlaceholder`, `getByText`, `getByAltText`, `getByTitle`.
4. `getByTestId(id)`: only when nothing above identifies the element, and
   with a comment why.

Rules:

1. **Locators match text exactly since 5.0** (`browser.locators.exact` is
   `true`). Measured: `getByText("Email")` did not find "Email alerts". Use
   the full text, or a regular expression for a part.
2. A locator is lazy: it finds the element when an action or an
   assertion uses it, and again on each retry.
3. `document.querySelector` and class names tie the test to markup that
   is free to change; `scripts/vitest/test-smells.ts` reports them in
   browser tests.
4. A locator that finds nothing prints the ARIA tree of the searched
   subtree since 5.0 (`browser.locators.errorFormat`: `aria`, `html` or
   `all`). Read it: it shows the roles and names that are really there.

## Acting

1. Use the locator's methods (`click`, `fill`, `hover`, `selectOptions`)
   or `userEvent` from `vitest/browser`. They send real browser events
   through the provider: focus moves, labels forward clicks, a disabled
   control ignores them.
2. `click({ force: true })` skips the actionability checks. Use it only to
   prove that a disabled control ignores a click, as the template does.
3. `userEvent.keyboard("{Tab}")`, `userEvent.type`, `userEvent.upload`,
   `userEvent.dragAndDrop`; since 5.1 the experimental `userEvent.pointer`
   for low-level pointer sequences.
4. `alert`, `confirm` and `prompt` would block the page, so Vitest
   replaces them (measured: `confirm()` returned `false`). Stub them with
   the answer the test needs.

## Asserting

1. **`await expect.element(locator).matcher()`** retries until the DOM
   settles. A plain `expect(locator.element())` reads once and races with
   React.
2. **`toHaveTextContent` checks the whole text exactly since 5.0**;
   measured, `"Hello"` did not match "Hello, World!". For a part or a
   pattern use `toMatchTextContent`.
3. Matchers for state: `toBeChecked`, `toBeDisabled`, `toBeVisible`,
   `toHaveAccessibleName`, `toHaveAttribute`, `toHaveFocus`, `toHaveValue`.
4. **A missing element waits until the test times out.** Measured in
   5.1.2: `expect.element(locator)` on a locator that matched nothing
   waited about 15 s, the browser test timeout, and failed with `Cannot
   find element with locator` and the ARIA tree. Pass `{ timeout: 1000 }` to `expect.element` when
   the element may legitimately be absent, and assert absence with
   `.not.toBeInTheDocument()`.
5. Assert the callback a component reports (`onCheckedChange` called once
   with `true`) and what the user sees. Do not assert class names, the
   internal state or the number of renders.

## What to test in a component, and what not

Test:

1. The contract of the component: what it shows for its props, what it
   reports through its callbacks, how it reacts to the keyboard and the
   pointer.
2. Accessibility the user depends on: the role and name of each control,
   focus order and visible focus, disabled and error states announced.
3. One test per behaviour, not per prop. A component with five visual
   variants needs no five tests that each check a class.

Do not test:

1. The parts library itself. That a Base UI switch toggles on click is
   Base UI's contract; test what your component adds around it (the label,
   the reported value, the disabled rule).
2. Styling by class name or by computed style values, except where a
   style is the requirement (a hidden element must not be visible).
3. The same rule again: a formatting rule proven by a unit test or a law
   is not proven again through the component.

## Timeouts, traces and debugging

1. **Trace View records the steps of a failed test** (since 5.1 on by
   default in `failure-only` mode): the error report ends with the steps,
   and the HTML reporter and the UI show a DOM snapshot at each step.
   `browser.traceView: "on"` records every test; `browser.traceView.enabled`
   is deprecated.
2. Failure screenshots go to `.vitest/attachments/failure-screenshots/`
   since 5.0.
3. `screen.debug()` prints the rendered DOM; `--browser.headless=false`
   shows the page.
4. Since 5.1 locator actions and `expect.element` advance fake timers
   while they wait, so a component with a debounce works under
   `vi.useFakeTimers()`.

## Errors and fixes

| Symptom | Cause | Fix |
| --- | --- | --- |
| `Executable doesn't exist` | Browser not installed for this Playwright version | `bunx playwright install --only-shell chromium` from the project |
| A browser window opens on a dev machine | `headless` defaults to `true` only in CI | `headless: true` in the config |
| `Cannot find element with locator: page.getByText('Item')` | Exact matching since 5.0 | Full text or a regular expression |
| `toHaveTextContent` fails on a part of the text | Exact since 5.0 | `toMatchTextContent` |
| Test runs 15 s, then `Cannot find element with locator` or `TestTimeoutError ... expect.element()` | Element never appears | Read the ARIA tree; set `timeout` on `expect.element` |
| `vitest/browser can be imported only inside the Browser Mode` | A browser test ran on Node or under `bun test` | Fix the project `include`; run `bun run test` |
| `vi.spyOn` on a module namespace throws | Sealed namespace in the browser | `vi.mock(path, { spy: true })` |
| Element found, click does nothing | Covered or disabled | Read the trace; fix the component, not `force` |
| Many files fail with click timeouts, the log says `<vite-error-overlay> intercepts pointer events` | One file has an import that does not resolve; Vite lays its error page over every test. `server.hmr.overlay: false` does not help (run with 5.1.2) | Search the output for `Failed to resolve import` and repair that file first |
