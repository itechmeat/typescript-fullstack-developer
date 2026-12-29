# Testing components by behaviour

Read this when writing or reviewing tests of React components, hooks,
reducers or the data layer. How to install, configure and run Vitest, its
browser mode and its mocks is the topic `vitest`; this file says what to
test in a React app and how to write those tests. Checked with Vitest
5.1.2 in browser mode (Playwright 1.66.1, Chromium), `vitest-browser-react`
2.3.0, React 19.3.1 and TanStack Query 5.109.0 on the templates of this
topic.

## Contents

- What to test where
- A component test
- Finding elements
- Server data in tests
- Forms, async and errors
- What not to test

## What to test where

| Code | Test | Runner project |
| --- | --- | --- |
| Reducers, pure helpers, schemas | Plain function calls, no rendering | `unit` on Node (`*.test.ts`) |
| Query options and `fetchJson` | A real test QueryClient against a stubbed `fetch` | `unit` on Node |
| Components, forms, regions with Suspense and boundaries | Render in a real browser, act like a user, read the screen | `browser` (`*.browser.test.tsx`) |
| A custom hook | Through a small component that uses it, by what it shows | `browser` |
| A whole flow across routes | End-to-end tests against the built app | Outside this topic |

Browser mode by default: components are tested with real layout, focus,
CSS Modules and the accessibility tree. The project layout and config
are in the topic `vitest`. Run with `bun run test`, never `bun test`,
which starts Bun's runner instead.

## A component test

```tsx
test("a refused value keeps the text and points at the field", async () => {
  vi.stubGlobal("fetch", vi.fn());
  const screen = await renderWithProviders(<SubjectForm userId="u1" />);
  const name = screen.getByRole("textbox", { name: "Name" });

  await name.fill("   ");
  await screen.getByRole("button", { name: "Create" }).click();

  await expect.element(name).toHaveAttribute("aria-invalid", "true");
  await expect.element(name).toHaveAccessibleDescription("Enter a name");
});
```

1. **Arrange, act, assert on the screen.** Render, do what a user does
   (fill, click, press keys), then assert what a user perceives (text,
   roles, values, focus, what was sent to the server).
2. **One behaviour per test,** named as a sentence about the user's
   view: "a failed load shows an alert, and retry loads again".
3. **Every assertion on the DOM is awaited** with `expect.element`, which
   retries until it passes or times out. No `sleep`, no manual `act`.
4. **Render through one helper** that adds the providers of the app with
   fresh instances per test: `templates/react/render-with-providers.tsx`
   creates a new QueryClient without retries for each test.

## Finding elements

In this order, the first that works:

1. `getByRole(role, { name })`: what assistive technology sees. If it
   cannot find a control, the control is not accessible; fix the
   component, not the query.
2. `getByLabelText`: a form field by its label.
3. `getByText`: non-interactive content.
4. `getByTestId`: only for an element with no role, text or label, and
   never for a control.

Never select by class name, CSS Modules hash or DOM structure. They
change with styling and tell nothing about behaviour.

## Server data in tests

1. **Stub `fetch`, not the query hook or the module.** The query, the
   schema, Suspense and the error boundary then run as in the app, and a
   wrong URL or a schema mismatch fails the test.
2. Each test sets its own answers. Unstub in `afterEach`
   (`vi.unstubAllGlobals()`), or set `unstubGlobals: true` in the config.
3. Assert on the request when it is the behaviour: the URL with the
   typed filter, the body of a POST.
4. Test the failure path once per region: an error answer shows the
   alert, retry recovers. `templates/react/SubjectList.browser.test.tsx`
   does it.
5. Data-layer details (keys, cache entries, retry policy) are tested on
   Node in `templates/react/subject-queries.test.ts`, not through the UI.

To look at the running page once, without writing a test:
[../methodology/page-check.md](../methodology/page-check.md).

## Forms, async and errors

1. Fill and submit like a user; assert on the message, the field state
   and the request. Do not call the action function directly.
2. Pending states are hard to see in a fast test; test them only when
   they carry behaviour (a button that ignores a second click).
3. Error boundaries: render a child that throws, assert the fallback,
   reset, assert recovery (`templates/react/ErrorBoundary.browser.test.tsx`).
   React logs caught errors to the console; that is expected.
4. A test that passes on the first run was not seen to fail. Break the
   component once (remove the `aria-describedby`, swap the key) and watch
   the test fail before trusting it.

## What not to test

1. Internal state, hook return values, the number of renders, props
   passed to children. They change with refactoring while the screen
   stays the same.
2. Snapshots of component markup. They pass for broken behaviour and
   fail for harmless changes.
3. Library behaviour (that TanStack Query caches, that Base UI traps
   focus). Test your use of it through the screen.
4. Styling details, unless the style is the behaviour (an element hidden
   with CSS must not be visible: `toBeVisible`).
5. The same behaviour twice at two levels. A reducer case tested as a
   function is not tested again through clicks.
